#import <Cocoa/Cocoa.h>
#import <dlfcn.h>

static NSImage *artwork;
static NSMapTable<NSWindow *, NSView *> *windows;
static NSTimer *timer;
static const NSUInteger samplesPerSecond = 30;
static const CGFloat minimumScale = 1.04;
static int connection;
static CGError (*windowTransform)(int, CGWindowID, CGAffineTransform *);

@interface SupatermMissionControlView : NSView
@end

@implementation SupatermMissionControlView
- (NSView *)hitTest:(NSPoint)point {
    return nil;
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
    for (NSWindow *window in windows) {
        NSView *overlay = [windows objectForKey:window];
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
        if (@available(macOS 27.0, *)) {
            if (subscribe(spaceChanged, 1325, NULL)) return;
        } else {
            if (subscribe(spaceChanged, 1327, NULL)) return;
        }
        windows = [NSMapTable weakToStrongObjectsMapTable];
    });
    if (!windows) return;
    NSView *overlay = [[SupatermMissionControlView alloc] init];
    overlay.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    [windows setObject:overlay forKey:window];
}
