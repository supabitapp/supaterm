#import <Cocoa/Cocoa.h>
#import <QuartzCore/QuartzCore.h>
#import <dlfcn.h>

@interface SupatermMissionControlView : NSView
@property(nonatomic, strong) CALayer *pulse;
@property(nonatomic) int working;
@property(nonatomic) int waiting;
@property(nonatomic, copy) NSString *workingLabel;
@property(nonatomic, copy) NSString *waitingLabel;
@end

static NSImage *artwork;
static NSString *pulsePath;
static NSArray *pulseFrames;
static CFTimeInterval pulseDuration;
static CGFloat pulseCenterX;
static __weak NSWindow *mainWindow;
static SupatermMissionControlView *panel;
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
    pulseCenterX = [pulse[@"centerX"] doubleValue];
    pulseDuration = [pulse[@"seconds"] doubleValue];
    return frames.count && pulseDuration > 0 ? frames : nil;
}

@implementation SupatermMissionControlView
- (NSView *)hitTest:(NSPoint)point {
    return nil;
}

- (void)syncPulse {
    BOOL animate = self.window && self.working > 0 &&
        !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
    if (animate == (self.pulse != nil)) return;
    [self.pulse removeFromSuperlayer];
    self.pulse = nil;
    if (!animate) return;
    if (!pulseFrames) pulseFrames = loadPulse(pulsePath);
    if (!pulseFrames) return;
    self.pulse = [CALayer layer];
    self.pulse.actions = @{@"contents": NSNull.null};
    self.pulse.contents = pulseFrames.firstObject;
    [self.layer addSublayer:self.pulse];
    self.needsLayout = YES;
}

- (void)viewDidMoveToWindow {
    [super viewDidMoveToWindow];
    [self syncPulse];
}

- (void)layout {
    [super layout];
    if (!self.pulse) return;
    CGImageRef image = (__bridge CGImageRef)self.pulse.contents;
    CGFloat scale = NSHeight(self.bounds) / artwork.size.height;
    CGFloat width = CGImageGetWidth(image) * scale;
    CGFloat height = CGImageGetHeight(image) * scale;
    self.pulse.frame = CGRectMake(pulseCenterX * scale - width / 2, NSMidY(self.bounds) - height / 2,
                                  width, height);
}

static void drawLine(NSString *text, NSFont *font, NSColor *color, NSRect box) {
    CGFloat width = [text sizeWithAttributes:@{NSFontAttributeName: font}].width;
    if (width > NSWidth(box)) {
        font = [NSFont fontWithDescriptor:font.fontDescriptor size:font.pointSize * NSWidth(box) / width];
    }
    NSDictionary *attributes = @{NSFontAttributeName: font, NSForegroundColorAttributeName: color};
    NSSize size = [text sizeWithAttributes:attributes];
    [text drawAtPoint:NSMakePoint(NSMidX(box) - size.width / 2, NSMidY(box) - size.height / 2)
        withAttributes:attributes];
}

static void drawStat(int count, NSString *label, NSColor *color, NSRect column) {
    CGFloat height = NSHeight(column);
    NSRect number = NSMakeRect(NSMinX(column), height * 0.36, NSWidth(column), height * 0.52);
    NSRect caption = NSMakeRect(NSMinX(column), height * 0.13, NSWidth(column), height * 0.22);
    drawLine(@(count).stringValue, [NSFont monospacedDigitSystemFontOfSize:height * 0.43
        weight:NSFontWeightSemibold], count ? color : [NSColor colorWithWhite:0.48 alpha:1], number);
    drawLine(label, [NSFont systemFontOfSize:height * 0.15 weight:NSFontWeightMedium],
        [NSColor colorWithWhite:0.82 alpha:1], caption);
}

- (void)drawRect:(NSRect)dirtyRect {
    [artwork drawInRect:self.bounds];
    CGFloat width = NSWidth(self.bounds);
    CGFloat height = NSHeight(self.bounds);
    [[NSColor colorWithWhite:1 alpha:0.16] setFill];
    NSRectFill(NSMakeRect(width * 0.56, height * 0.22, 1, height * 0.56));
    drawStat(self.working, self.workingLabel, NSColor.whiteColor,
             NSMakeRect(width * 0.25, 0, width * 0.28, height));
    drawStat(self.waiting, self.waitingLabel, [NSColor colorWithSRGBRed:1 green:0.77 blue:0.42 alpha:1],
             NSMakeRect(width * 0.59, 0, width * 0.37, height));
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

static BOOL updatePanel(BOOL active) {
    NSWindow *window = mainWindow;
    CGAffineTransform transform;
    if (!active || !window.isVisible || window.isMiniaturized || !(panel.working || panel.waiting) ||
        windowTransform(connection, (CGWindowID)window.windowNumber, &transform) != kCGErrorSuccess ||
        transform.a <= minimumScale || transform.d <= minimumScale) {
        if (panel.superview) [panel removeFromSuperview];
        return NO;
    }
    if (!panel.superview) {
        NSRect bounds = window.contentView.bounds;
        CGFloat width = MIN(NSWidth(bounds) * 0.64, NSHeight(bounds) * 0.9);
        CGFloat height = width * artwork.size.height / artwork.size.width;
        CGFloat y = NSHeight(bounds) * 0.09;
        if (window.contentView.isFlipped) y = NSHeight(bounds) - y - height;
        panel.frame = NSMakeRect(NSMidX(bounds) - width / 2, y, width, height);
        panel.layer.cornerRadius = height * 0.2;
        panel.needsDisplay = YES;
        [window.contentView addSubview:panel positioned:NSWindowAbove relativeTo:nil];
    }
    if (panel.pulse && pulseFrames.count) {
        NSUInteger index = (NSUInteger)(CACurrentMediaTime() * pulseFrames.count / pulseDuration);
        id frame = pulseFrames[index % pulseFrames.count];
        if (panel.pulse.contents != frame) panel.pulse.contents = frame;
    }
    return YES;
}

static void spaceChanged(unsigned type, __unused void *data,
                         __unused size_t length, __unused void *context) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (timer || !mainWindow || !(panel.working || panel.waiting)) return;
        __block BOOL active = overviewVisible();
        if (!active && !type) return;
        __block NSUInteger ticks = 0;
        __block NSUInteger idleTicks = 0;
        timer = [NSTimer timerWithTimeInterval:1.0 / samplesPerSecond repeats:YES block:^(NSTimer *tick) {
            ticks++;
            if (!active && ticks < 3) return;
            if (!active || ticks % 6 == 0) active = overviewVisible();
            idleTicks = updatePanel(active) ? 0 : idleTicks + 1;
            if (!active || idleTicks >= samplesPerSecond) {
                [tick invalidate];
                timer = nil;
                pulseFrames = nil;
            }
        }];
        [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
        if (active) updatePanel(YES);
    });
}

void SupatermSetMissionControlActivity(int windowNumber, const char *imagePath, int working, int waiting,
                                        const char *workingLabel, const char *waitingLabel) {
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
        panel = [[SupatermMissionControlView alloc] init];
        panel.wantsLayer = YES;
        panel.layer.masksToBounds = YES;
        panel.layer.cornerCurve = kCACornerCurveContinuous;
        panel.layer.borderWidth = 1;
        panel.layer.borderColor = [NSColor colorWithWhite:1 alpha:0.21].CGColor;
    });
    if (!panel) return;
    if (mainWindow != window || !(working || waiting)) [panel removeFromSuperview];
    mainWindow = window;
    panel.working = working;
    panel.waiting = waiting;
    panel.workingLabel = @(workingLabel);
    panel.waitingLabel = @(waitingLabel);
    [panel syncPulse];
    panel.needsDisplay = YES;
    if (!timer && (working || waiting)) spaceChanged(0, NULL, 0, NULL);
}
