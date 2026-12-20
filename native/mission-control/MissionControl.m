#import <Cocoa/Cocoa.h>
#import <QuartzCore/QuartzCore.h>
#import <dlfcn.h>

@interface SupatermMissionControlView : NSView
@property(nonatomic, strong) CALayer *pulse;
@end

static NSImage *artwork;
static NSString *pulsePath;
static NSArray *pulseFrames;
static CFTimeInterval pulseDuration;
static NSMapTable<NSWindow *, SupatermMissionControlView *> *windows;
static NSTimer *timer;
static const NSUInteger samplesPerSecond = 30;
static const CGFloat minimumScale = 1.04;
static int connection;
static CGError (*windowTransform)(int, CGWindowID, CGAffineTransform *);

static NSArray *loadPulse(NSString *path) {
    NSData *data = [NSData dataWithContentsOfFile:path];
    if (!data) return nil;
    NSDictionary *pulse = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    NSUInteger width = [pulse[@"width"] unsignedIntegerValue];
    NSUInteger height = [pulse[@"height"] unsignedIntegerValue];
    if (!width || !height) return nil;
    CGColorSpaceRef colors = CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx = CGBitmapContextCreate(NULL, width, height, 8, 0, colors,
                                             (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(colors);
    if (!ctx) return nil;
    CGContextTranslateCTM(ctx, 0, height);
    CGContextScaleCTM(ctx, 1, -1);
    NSMutableArray *frames = [NSMutableArray array];
    for (NSArray *frame in pulse[@"frames"]) {
        CGContextClearRect(ctx, CGRectMake(0, 0, width, height));
        for (NSArray<NSNumber *> *cell in frame) {
            CGFloat side = cell[2].doubleValue;
            CGRect pixel = CGRectMake(cell[0].doubleValue, cell[1].doubleValue, side, side);
            CGFloat alpha = cell[3].doubleValue / 255;
            CGContextSetRGBFillColor(ctx, 1, 0.85, 0.35, alpha * 0.18);
            CGContextFillRect(ctx, CGRectInset(pixel, -3, -3));
            CGContextSetRGBFillColor(ctx, 1, 1, 0.96, alpha);
            CGContextFillRect(ctx, pixel);
        }
        [frames addObject:CFBridgingRelease(CGBitmapContextCreateImage(ctx))];
    }
    CGContextRelease(ctx);
    pulseDuration = [pulse[@"seconds"] doubleValue];
    return frames.count && pulseDuration > 0 ? frames : nil;
}

@implementation SupatermMissionControlView
- (NSView *)hitTest:(NSPoint)point {
    return nil;
}

- (void)viewDidMoveToWindow {
    [super viewDidMoveToWindow];
    [self.pulse removeFromSuperlayer];
    self.pulse = nil;
    if (!self.window || NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) return;
    if (!pulseFrames) pulseFrames = loadPulse(pulsePath);
    if (!pulseFrames) return;
    self.pulse = [CALayer layer];
    self.pulse.actions = @{@"contents": NSNull.null};
    self.pulse.contents = pulseFrames.firstObject;
    [self.layer addSublayer:self.pulse];
    self.needsLayout = YES;
}

- (void)layout {
    [super layout];
    if (!self.pulse) return;
    CGImageRef image = (__bridge CGImageRef)self.pulse.contents;
    CGFloat scale = NSHeight(self.bounds) / artwork.size.height;
    CGFloat width = CGImageGetWidth(image) * scale;
    CGFloat height = CGImageGetHeight(image) * scale;
    self.pulse.frame = CGRectMake(NSMidX(self.bounds) - width / 2, NSMidY(self.bounds) - height / 2,
                                  width, height);
}

- (void)drawRect:(NSRect)dirtyRect {
    NSRect bounds = self.bounds;
    CGFloat height = NSHeight(bounds);
    CGFloat width = NSWidth(bounds);
    CGFloat imageWidth = height * artwork.size.width / artwork.size.height;
    [[NSColor colorWithWhite:0.04 alpha:1] setFill];
    NSRectFill(bounds);
    [artwork drawInRect:NSMakeRect((width - imageWidth) / 2, 0, imageWidth, height)];

    if (windows.count < 2) return;
    CGFloat size = MIN(width * 0.048, height * 0.059);
    NSMutableParagraphStyle *style = [[NSMutableParagraphStyle alloc] init];
    style.alignment = NSTextAlignmentCenter;
    style.lineBreakMode = NSLineBreakByTruncatingTail;
    [self.window.title drawInRect:NSMakeRect(width * 0.06, height * 0.075, width * 0.88, size * 1.25)
                   withAttributes:@{
        NSFontAttributeName: [NSFont systemFontOfSize:size weight:NSFontWeightSemibold],
        NSForegroundColorAttributeName: NSColor.whiteColor,
        NSParagraphStyleAttributeName: style
    }];
}
@end

static BOOL overviewVisible(void) {
    NSArray *onscreen = CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly,
                                                                     kCGNullWindowID));
    for (NSDictionary *info in onscreen) {
        int layer = [info[(id)kCGWindowLayer] intValue];
        NSString *owner = info[(id)kCGWindowOwnerName];
        if (@available(macOS 27.0, *)) {
            if (layer == 14 && [owner isEqual:@"WindowManager"]) return YES;
        } else if ((layer == 18 || layer == 20) && [owner isEqual:@"Dock"]) {
            return YES;
        }
    }
    return NO;
}

static BOOL updateOverlays(BOOL active) {
    BOOL anyShown = NO;
    id frame = nil;
    if (active && pulseFrames.count) {
        NSUInteger index = (NSUInteger)(CACurrentMediaTime() * pulseFrames.count / pulseDuration);
        frame = pulseFrames[index % pulseFrames.count];
    }
    for (NSWindow *window in windows) {
        SupatermMissionControlView *overlay = [windows objectForKey:window];
        CGAffineTransform transform;
        BOOL shown = active && window.isVisible && !window.isMiniaturized &&
            windowTransform(connection, (CGWindowID)window.windowNumber, &transform) == kCGErrorSuccess &&
            transform.a > minimumScale && transform.d > minimumScale;
        anyShown |= shown;
        if (shown && !overlay.superview) {
            overlay.frame = window.contentView.bounds;
            overlay.needsDisplay = YES;
            [window.contentView addSubview:overlay positioned:NSWindowAbove relativeTo:nil];
        } else if (!shown && overlay.superview) {
            [overlay removeFromSuperview];
        } else if (shown && overlay.pulse && frame && overlay.pulse.contents != frame) {
            overlay.pulse.contents = frame;
        }
    }
    return anyShown;
}

static void spaceChanged(__unused unsigned type, __unused void *data,
                         __unused size_t length, __unused void *context) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (timer || !windows.count || !overviewVisible()) return;
        __block NSUInteger ticks = 0;
        __block NSUInteger idleTicks = 0;
        timer = [NSTimer timerWithTimeInterval:1.0 / samplesPerSecond repeats:YES block:^(NSTimer *tick) {
            BOOL active = ++ticks % 6 != 0 || overviewVisible();
            idleTicks = updateOverlays(active) ? 0 : idleTicks + 1;
            if (!active || idleTicks >= samplesPerSecond) {
                [tick invalidate];
                timer = nil;
                pulseFrames = nil;
            }
        }];
        [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
        updateOverlays(YES);
    });
}

void SupatermObserveMissionControl(int windowNumber, const char *imagePath) {
    NSWindow *window = [NSApp windowWithWindowNumber:windowNumber];
    if (!window) return;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        void *library = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY);
        if (!library) return;
        int (*mainConnection)(void) = dlsym(library, "SLSMainConnectionID");
        windowTransform = dlsym(library, "SLSGetCatenatedWindowTransform");
        int (*subscribe)(typeof(spaceChanged) *, unsigned, void *) = dlsym(library, "CGSRegisterNotifyProc");
        if (!mainConnection || !windowTransform || !subscribe) return;
        connection = mainConnection();
        if (![NSFileManager.defaultManager fileExistsAtPath:@(imagePath)]) return;
        artwork = [[NSImage alloc] initByReferencingFile:@(imagePath)];
        pulsePath = [@(imagePath).stringByDeletingPathExtension stringByAppendingPathExtension:@"json"];
        if (@available(macOS 27.0, *)) {
            if (subscribe(spaceChanged, 1325, NULL)) return;
        } else {
            if (subscribe(spaceChanged, 1327, NULL)) return;
        }
        windows = [NSMapTable weakToStrongObjectsMapTable];
    });
    if (!windows) return;
    SupatermMissionControlView *overlay = [[SupatermMissionControlView alloc] init];
    overlay.wantsLayer = YES;
    overlay.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    [windows setObject:overlay forKey:window];
}
