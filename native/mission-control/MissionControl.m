#import <Cocoa/Cocoa.h>
#import <CoreText/CoreText.h>
#import <QuartzCore/QuartzCore.h>
#import <dlfcn.h>

@interface SupatermMissionControlView : NSView
@property(nonatomic, strong) CALayer *pulse;
@property(nonatomic, strong) NSArray *frames;
@property(nonatomic) CFTimeInterval duration;
@property(nonatomic) NSUInteger fadeGeneration;
@property(nonatomic) int working;
@property(nonatomic) int secondaryCount;
@property(nonatomic, strong) NSColor *secondaryColor;
@property(nonatomic, copy) NSString *workingLabel;
@property(nonatomic, copy) NSString *secondaryLabel;
@end

static NSImage *artwork;
static NSString *pulsePath;
static const CGFloat artworkPitch = 6;
static __weak NSWindow *mainWindow;
static SupatermMissionControlView *panel;
static NSTimer *timer;
static const NSUInteger samplesPerSecond = 30;
static const CGFloat minimumScale = 1.04;
static int connection;
static CGError (*windowTransform)(int, CGWindowID, CGAffineTransform *);

@implementation SupatermMissionControlView
- (NSArray *)loadPulse:(NSString *)path {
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
    self.duration = [pulse[@"seconds"] doubleValue];
    return frames.count && self.duration > 0 ? frames : nil;
}

- (NSView *)hitTest:(NSPoint)point {
    return nil;
}

- (void)fadeOut {
    if (!self.superview || self.alphaValue == 0) return;
    if (NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
        [self removeFromSuperview];
        return;
    }
    NSUInteger generation = ++self.fadeGeneration;
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext *context) {
        context.duration = 0.15;
        context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
        self.animator.alphaValue = 0;
    } completionHandler:^{
        if (self.fadeGeneration == generation && self.alphaValue == 0) [self removeFromSuperview];
    }];
}

- (void)syncPulse {
    BOOL animate = self.window && self.working > 0 &&
        !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
    if (animate == (self.pulse != nil)) return;
    [self.pulse removeFromSuperlayer];
    self.pulse = nil;
    self.frames = nil;
    if (!animate) return;
    self.frames = [self loadPulse:pulsePath];
    if (!self.frames) return;
    self.pulse = [CALayer layer];
    self.pulse.actions = @{@"contents": NSNull.null};
    self.pulse.contents = self.frames.firstObject;
    [self.layer addSublayer:self.pulse];
    self.needsLayout = YES;
}

- (void)advancePulse {
    if (!self.frames.count) return;
    NSUInteger index = (NSUInteger)(CACurrentMediaTime() * self.frames.count / self.duration);
    id frame = self.frames[index % self.frames.count];
    if (self.pulse.contents != frame) self.pulse.contents = frame;
}

- (void)viewDidMoveToWindow {
    [super viewDidMoveToWindow];
    [self syncPulse];
}

- (BOOL)hasActivity {
    return self.working || self.secondaryCount;
}

- (BOOL)hasBothStatuses {
    return self.working && self.secondaryCount;
}

- (CGFloat)gridPitch {
    return MIN(NSWidth(self.bounds) / 145, NSHeight(self.bounds) / 110);
}

- (NSPoint)boltCenter {
    CGFloat pitch = self.gridPitch;
    if (!self.hasActivity) {
        return NSMakePoint(NSMidX(self.bounds), NSMidY(self.bounds) + 11 * pitch);
    }
    CGFloat offset = self.hasBothStatuses ? 44 : 34;
    return NSMakePoint(NSMidX(self.bounds) - offset * pitch, NSMidY(self.bounds));
}

- (CGFloat)artworkScale {
    return self.gridPitch / artworkPitch * (self.hasActivity ? 0.91 : 0.74);
}

- (void)layout {
    [super layout];
    if (!self.pulse) return;
    CGImageRef image = (__bridge CGImageRef)self.pulse.contents;
    CGFloat scale = self.artworkScale;
    CGFloat width = CGImageGetWidth(image) * scale;
    CGFloat height = CGImageGetHeight(image) * scale;
    NSPoint center = self.boltCenter;
    self.pulse.frame = CGRectMake(center.x - width / 2, center.y - height / 2, width, height);
}

static void drawGridText(NSString *text, NSFont *font, NSColor *color, NSRect box, NSTextAlignment alignment) {
    NSAttributedString *string = [[NSAttributedString alloc] initWithString:text
        attributes:@{NSFontAttributeName: font}];
    CTLineRef line = CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)string);
    CGRect bounds = CTLineGetBoundsWithOptions(line, kCTLineBoundsUseGlyphPathBounds);
    if (CGRectIsEmpty(bounds)) {
        CFRelease(line);
        return;
    }
    CGFloat scale = MIN(NSWidth(box) / bounds.size.width, NSHeight(box) / bounds.size.height);
    CGFloat step = MAX(0.125, MIN(1, scale * font.capHeight / 14));
    size_t width = ceil(bounds.size.width * scale / step);
    size_t height = ceil(bounds.size.height * scale / step);
    CGContextRef mask = CGBitmapContextCreate(NULL, width, height, 8, 0, NULL, (CGBitmapInfo)kCGImageAlphaOnly);
    if (!mask) {
        CFRelease(line);
        return;
    }
    CGContextTranslateCTM(mask, width / 2.0, height / 2.0);
    CGContextScaleCTM(mask, scale / step, scale / step);
    CGContextSetTextPosition(mask, -CGRectGetMidX(bounds), -CGRectGetMidY(bounds));
    CTLineDraw(line, mask);
    CFRelease(line);
    const uint8_t *pixels = CGBitmapContextGetData(mask);
    size_t stride = CGBitmapContextGetBytesPerRow(mask);
    CGFloat left = alignment == NSTextAlignmentLeft ? NSMinX(box) : NSMidX(box) - width * step / 2;
    CGFloat top = NSMidY(box) + height * step / 2;
    [color setFill];
    for (size_t y = 0; y < height; y++) {
        for (size_t x = 0; x < width; x++) {
            if (pixels[y * stride + x] < 105) continue;
            NSRectFill(NSMakeRect(left + (x + 0.08) * step, top - (y + 0.92) * step,
                                  step * 0.84, step * 0.84));
        }
    }
    CGContextRelease(mask);
}

typedef NS_ENUM(NSInteger, StatusPosition) { StatusOnly, StatusTop, StatusBottom };

static void drawStatus(int count, NSString *label, NSColor *color, StatusPosition position) {
    BOOL stacked = position == StatusOnly;
    CGFloat y = position == StatusTop ? 17.5 : -17.5;
    NSRect numberBox = stacked ? NSMakeRect(-12, -5, 62, 27) : NSMakeRect(-24, y - 10, 30, 20);
    NSRect labelBox = stacked ? NSMakeRect(-16, -22, 70, 9) : NSMakeRect(10, y - 4, 53, 8);
    drawGridText(@(count).stringValue, [NSFont monospacedDigitSystemFontOfSize:64 weight:NSFontWeightBold],
                 color, numberBox, NSTextAlignmentCenter);
    drawGridText(label.uppercaseString, [NSFont monospacedSystemFontOfSize:64 weight:NSFontWeightSemibold],
                 color, labelBox, stacked ? NSTextAlignmentCenter : NSTextAlignmentLeft);
}

- (void)drawRect:(NSRect)dirtyRect {
    CGFloat pitch = self.gridPitch;
    NSPoint center = self.boltCenter;
    CGFloat scale = self.artworkScale;
    CGFloat width = artwork.size.width * scale;
    CGFloat height = artwork.size.height * scale;
    [[NSColor colorWithSRGBRed:0.035 green:0.043 blue:0.031 alpha:1] setFill];
    NSRectFill(self.bounds);
    [artwork drawInRect:NSMakeRect(center.x - width / 2, center.y - height / 2, width, height)];
    CGContextRef ctx = NSGraphicsContext.currentContext.CGContext;
    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, NSMidX(self.bounds), NSMidY(self.bounds));
    CGContextScaleCTM(ctx, pitch, pitch);
    if (self.hasActivity) {
        BOOL both = self.hasBothStatuses;
        if (both) {
            [[NSColor colorWithWhite:0.28 alpha:1] setFill];
            for (NSInteger x = -20; x < 60; x += 2) NSRectFill(NSMakeRect(x - 0.32, -0.32, 0.64, 0.64));
        }
        NSColor *working = [NSColor colorWithSRGBRed:0.49 green:0.83 blue:0.99 alpha:1];
        if (self.working) drawStatus(self.working, self.workingLabel, working, both ? StatusTop : StatusOnly);
        if (self.secondaryCount) {
            drawStatus(self.secondaryCount, self.secondaryLabel, self.secondaryColor,
                       both ? StatusBottom : StatusOnly);
        }
    } else {
        drawGridText(self.workingLabel.uppercaseString,
            [NSFont monospacedSystemFontOfSize:64 weight:NSFontWeightSemibold],
            NSColor.lightGrayColor, NSMakeRect(-35, -29, 70, 8), NSTextAlignmentCenter);
    }
    CGContextRestoreGState(ctx);
}
@end

static BOOL overviewVisible(void) {
    NSArray *onscreen = CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly,
                                                                     kCGNullWindowID));
    for (NSDictionary *info in onscreen) {
        int layer = [info[(id)kCGWindowLayer] intValue];
        NSString *owner = info[(id)kCGWindowOwnerName];
        if (layer == 14 && [owner isEqual:@"WindowManager"]) return YES;
    }
    return NO;
}

static BOOL updatePanel(BOOL active) {
    NSWindow *window = mainWindow;
    CGAffineTransform transform;
    if (!active || !window.isVisible || window.isMiniaturized ||
        windowTransform(connection, (CGWindowID)window.windowNumber, &transform) != kCGErrorSuccess ||
        transform.a <= minimumScale || transform.d <= minimumScale) {
        [panel fadeOut];
        return NO;
    }
    if (panel.alphaValue != 1) panel.alphaValue = 1;
    if (!panel.superview) {
        panel.frame = window.contentView.bounds;
        panel.needsDisplay = YES;
        [window.contentView addSubview:panel positioned:NSWindowAbove relativeTo:nil];
    }
    [panel advancePulse];
    return YES;
}

static void beginTracking(BOOL notified) {
    if (timer || !mainWindow) return;
    __block BOOL active = overviewVisible();
    if (!active && !notified) return;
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
        }
    }];
    [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
    if (active) updatePanel(YES);
}

static void spaceChanged(__unused unsigned type, __unused void *data,
                         __unused size_t length, __unused void *context) {
    dispatch_async(dispatch_get_main_queue(), ^{ beginTracking(YES); });
}

bool SupatermInstallMissionControl(const char *directory) {
    if (![NSProcessInfo.processInfo isOperatingSystemAtLeastVersion:(NSOperatingSystemVersion){27, 0, 0}]) return false;
    if (panel) return true;
    void *library = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY);
    if (!library) return false;
    int (*mainConnection)(void) = dlsym(library, "SLSMainConnectionID");
    windowTransform = dlsym(library, "SLSGetCatenatedWindowTransform");
    int (*subscribe)(typeof(spaceChanged) *, unsigned, void *) = dlsym(library, "CGSRegisterNotifyProc");
    if (!mainConnection || !windowTransform || !subscribe) return false;
    connection = mainConnection();
    NSString *imagePath = [@(directory) stringByAppendingPathComponent:@"Wake.png"];
    if (![NSFileManager.defaultManager fileExistsAtPath:imagePath]) return false;
    artwork = [[NSImage alloc] initByReferencingFile:imagePath];
    pulsePath = [@(directory) stringByAppendingPathComponent:@"Wake.json"];
    if (subscribe(spaceChanged, 1325, NULL)) return false;
    panel = [[SupatermMissionControlView alloc] init];
    panel.wantsLayer = YES;
    panel.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    return true;
}

typedef struct {
    int working;
    int secondaryCount;
    const char *secondaryKind;
    const char *workingLabel;
    const char *secondaryLabel;
} MissionControlActivity;

void SupatermSetMissionControlActivity(int windowNumber, const MissionControlActivity *activity) {
    NSWindow *window = [NSApp windowWithWindowNumber:windowNumber];
    if (!panel || !window) return;
    if (!activity) {
        if (mainWindow == window) {
            [panel removeFromSuperview];
            mainWindow = nil;
            [timer invalidate];
            timer = nil;
        }
        return;
    }
    BOOL attaching = mainWindow != window;
    if (attaching) [panel removeFromSuperview];
    mainWindow = window;
    panel.working = activity->working;
    panel.secondaryCount = activity->secondaryCount;
    if (strcmp(activity->secondaryKind, "unread") == 0) {
        panel.secondaryColor = [NSColor colorWithSRGBRed:0.43 green:0.91 blue:0.66 alpha:1];
    } else if (strcmp(activity->secondaryKind, "approval") == 0) {
        panel.secondaryColor = [NSColor colorWithSRGBRed:0.99 green:0.83 blue:0.30 alpha:1];
    } else {
        panel.secondaryColor = [NSColor colorWithSRGBRed:0.65 green:0.71 blue:0.99 alpha:1];
    }
    panel.workingLabel = @(activity->workingLabel);
    panel.secondaryLabel = @(activity->secondaryLabel);
    [panel syncPulse];
    panel.needsLayout = YES;
    panel.needsDisplay = YES;
    if (attaching) beginTracking(NO);
}
