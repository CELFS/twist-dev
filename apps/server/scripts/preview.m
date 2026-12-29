// Desktop background previews. Built alongside the native server helpers.
#import <AppKit/AppKit.h>

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 2) return 1;
        NSURL *url = [NSURL URLWithString:@(argv[1])];
        if (!([url.scheme isEqual:@"http"] || [url.scheme isEqual:@"https"])) return 1;
        NSWorkspace *workspace = NSWorkspace.sharedWorkspace;
        NSURL *handler = [workspace URLForApplicationToOpenURL:url];
        if (!handler) return 1;
        [NSApplication sharedApplication];
        NSWorkspaceOpenConfiguration *config = NSWorkspaceOpenConfiguration.configuration;
        config.activates = NO;
        NSRunningApplication *source = workspace.frontmostApplication;
        __block BOOL watching = [source.bundleIdentifier isEqual:@"dev.twist.desktop"];
        __block BOOL opened = NO;
        const NSTimeInterval window = 0.75;
        NSTimeInterval start = NSProcessInfo.processInfo.systemUptime;

        // A browser can activate itself despite activates=NO. Only return to the
        // original window's app for an immediate activation by the URL handler.
        id observer = [workspace.notificationCenter addObserverForName:NSWorkspaceDidActivateApplicationNotification
            object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
                NSRunningApplication *app = note.userInfo[NSWorkspaceApplicationKey];
                if (!watching || [app isEqual:source]) return;
                NSTimeInterval elapsed = NSProcessInfo.processInfo.systemUptime - start;
                if (![app.bundleURL isEqual:handler] || elapsed > window ||
                    CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, kCGEventLeftMouseDown) < elapsed ||
                    CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, kCGEventFlagsChanged) < elapsed) {
                    watching = NO;
                    return;
                }
                if (app.active && !source.hidden && !source.terminated) [source activateWithOptions:0];
            }];
        [workspace openURLs:@[url] withApplicationAtURL:handler configuration:config
            completionHandler:^(NSRunningApplication *app, NSError *error) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    if (!app || error) exit(1);
                    opened = YES;
                    if (!watching) exit(0);
                });
            }];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, window * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
            watching = NO;
            [workspace.notificationCenter removeObserver:observer];
            if (opened) exit(0);
        });
        [NSRunLoop.mainRunLoop run];
        return 1;
    }
}
