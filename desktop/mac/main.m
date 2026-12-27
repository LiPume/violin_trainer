#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

@interface App : NSObject <NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler>
@property(strong) NSWindow *window;
@property(strong) WKWebView *web;
@property(strong) NSURL *home;
@end

@implementation App
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return YES; }
- (void)importImages:(id)sender { [self.web evaluateJavaScript:@"document.getElementById('files').click()" completionHandler:nil]; }
- (void)exportMusic:(id)sender { [self.web evaluateJavaScript:@"if(!document.getElementById('editor').hidden)document.getElementById('export').click()" completionHandler:nil]; }
- (void)undoEdit:(id)sender { [self.web evaluateJavaScript:@"document.getElementById('undo').click()" completionHandler:nil]; }

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    NSMenu *bar = [[NSMenu alloc] init];
    NSMenu *app = [[NSMenu alloc] initWithTitle:@"弦音"];
    [bar addItemWithTitle:@"弦音" action:nil keyEquivalent:@""].submenu = app;
    [app addItemWithTitle:@"关于弦音" action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
    [app addItemWithTitle:@"隐藏弦音" action:@selector(hide:) keyEquivalent:@"h"];
    [app addItemWithTitle:@"退出弦音" action:@selector(terminate:) keyEquivalent:@"q"];
    NSMenu *file = [[NSMenu alloc] initWithTitle:@"乐谱"];
    [bar addItemWithTitle:@"乐谱" action:nil keyEquivalent:@""].submenu = file;
    [file addItemWithTitle:@"导入谱图…" action:@selector(importImages:) keyEquivalent:@"o"].target = self;
    [file addItemWithTitle:@"导出 MusicXML…" action:@selector(exportMusic:) keyEquivalent:@"s"].target = self;
    [file addItemWithTitle:@"撤销校对" action:@selector(undoEdit:) keyEquivalent:@"z"].target = self;
    [file addItemWithTitle:@"关闭窗口" action:@selector(performClose:) keyEquivalent:@"w"];
    NSApp.mainMenu = bar;

    NSRect area = NSScreen.mainScreen.visibleFrame;
    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,MIN(area.size.width-36,1360),MIN(area.size.height-56,870))
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskResizable|NSWindowStyleMaskMiniaturizable
        backing:NSBackingStoreBuffered defer:NO];
    self.window.title = @"弦音 · 乐谱夹";
    self.window.releasedWhenClosed = NO;
    self.window.minSize = NSMakeSize(850,570);
    [self.window center];
    [self.window setFrameAutosaveName:@"XianyinEditor"];
    WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
    [config.userContentController addScriptMessageHandler:self name:@"saveScore"];
    self.web = [[WKWebView alloc] initWithFrame:self.window.contentView.bounds configuration:config];
    self.web.UIDelegate = self;
    self.web.navigationDelegate = self;
    self.window.contentView = self.web;
    NSURL *root = [NSBundle.mainBundle.resourceURL URLByAppendingPathComponent:@"editor"];
    self.home = [root URLByAppendingPathComponent:@"index.html"];
    [self.web loadFileURL:self.home allowingReadAccessToURL:root];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}
- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action decisionHandler:(void (^)(WKNavigationActionPolicy))reply {
    reply([action.request.URL.path isEqualToString:self.home.path] && action.request.URL.isFileURL ?
          WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)webView:(WKWebView *)webView runOpenPanelWithParameters:(WKOpenPanelParameters *)params initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))reply {
    NSOpenPanel *panel = NSOpenPanel.openPanel;
    panel.allowsMultipleSelection = params.allowsMultipleSelection;
    panel.allowedContentTypes = @[UTTypePNG,UTTypeJPEG,UTTypeWebP];
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r){
        reply(r==NSModalResponseOK ? panel.URLs : nil);
    }];
}
- (void)webView:(WKWebView *)webView runJavaScriptConfirmPanelWithMessage:(NSString *)message initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))reply {
    NSAlert *alert = [[NSAlert alloc] init];
    alert.messageText = message;
    [alert addButtonWithTitle:@"取消"];
    [alert addButtonWithTitle:@"移除"];
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r){reply(r==NSAlertSecondButtonReturn);}];
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)msg {
    if (!msg.frameInfo.isMainFrame || ![self.web.URL.path isEqualToString:self.home.path] ||
        ![msg.body isKindOfClass:NSDictionary.class]) return;
    NSString *filename = msg.body[@"name"], *xml = msg.body[@"xml"];
    if (![filename isKindOfClass:NSString.class] || ![xml isKindOfClass:NSString.class] ||
        ![xml hasPrefix:@"<?xml"] || ![filename.pathExtension isEqualToString:@"musicxml"]) return;
    NSSavePanel *panel = NSSavePanel.savePanel;
    panel.nameFieldStringValue = filename.lastPathComponent;
    panel.allowedContentTypes = @[[UTType typeWithFilenameExtension:@"musicxml"] ?: UTTypeXML];
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r){
        if (r!=NSModalResponseOK) return;
        NSError *err = nil;
        if (![xml writeToURL:panel.URL atomically:YES encoding:NSUTF8StringEncoding error:&err])
            [NSApp presentError:err];
        else [self.web evaluateJavaScript:@"toast('乐谱已导出')" completionHandler:nil];
    }];
}
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        NSApplication *application = NSApplication.sharedApplication;
        __attribute__((objc_precise_lifetime)) App *delegate = [[App alloc] init];
        application.delegate = delegate;
        [application setActivationPolicy:NSApplicationActivationPolicyRegular];
        [application run];
        application.delegate = nil;
        (void)delegate;
    }
    return 0;
}
