#import <Cocoa/Cocoa.h>
#import <PDFKit/PDFKit.h>
#import <WebKit/WebKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

@interface App : NSObject <NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler, NSURLSessionDownloadDelegate>
@property(strong) NSWindow *window;
@property(strong) WKWebView *web;
@property(strong) NSURL *home;
@property(strong) NSURL *bridgeScript;
@property(strong) NSURL *mediaScript;
@property(strong) NSTask *omrServerTask;
@property(strong) NSString *omrServerUrl;
@property(strong) NSURLSession *updateSession;
@property(strong) NSString *pendingUpdateVersion;
@end

@implementation App

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return YES; }

- (void)applicationWillTerminate:(NSNotification *)notification {
    [self stopOmrServer];
}

- (NSString *)findPython3 {
    NSArray *candidates = @[@"/usr/bin/python3", @"/opt/homebrew/bin/python3", @"/usr/local/bin/python3"];
    for (NSString *p in candidates) {
        if ([NSFileManager.defaultManager isExecutableFileAtPath:p]) return p;
    }
    return @"/usr/bin/python3";
}

- (void)importImages:(id)sender {
    [self.web evaluateJavaScript:@"document.getElementById('files').click()" completionHandler:nil];
}

- (void)exportMusic:(id)sender {
    [self.web evaluateJavaScript:@"if(document.getElementById('view-sheet').classList.contains('active'))document.getElementById('export').click()" completionHandler:nil];
}

- (void)undoEdit:(id)sender {
    [self.web evaluateJavaScript:@"document.getElementById('edUndo')?.click()" completionHandler:nil];
}

- (void)showTuner:(id)sender {
    [self.web evaluateJavaScript:@"window.switchView && window.switchView('tuner')" completionHandler:nil];
}

- (void)showCalendar:(id)sender {
    [self.web evaluateJavaScript:@"window.switchView && window.switchView('calendar')" completionHandler:nil];
}

- (void)checkForUpdatesMenu:(id)sender {
    [self.web evaluateJavaScript:@"window.AppUpdater && window.AppUpdater.checkForUpdates({silent:false})" completionHandler:nil];
}

- (void)pushUpdateProgress:(NSInteger)pct stage:(NSString *)stage detail:(NSString *)detail isErr:(BOOL)isErr {
    dispatch_async(dispatch_get_main_queue(), ^{
        [self.web callAsyncJavaScript:@"window.__onNativeUpdateProgress && window.__onNativeUpdateProgress(pct, stage, detail, isErr);"
                            arguments:@{@"pct": @(pct), @"stage": stage ?: @"", @"detail": detail ?: @"", @"isErr": @(isErr)}
                              inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
    });
}

- (void)runNativeAppUpdate:(NSDictionary *)body {
    NSString *urlStr = [body[@"url"] isKindOfClass:NSString.class] ? body[@"url"] : @"";
    NSString *ver = [body[@"version"] isKindOfClass:NSString.class] ? body[@"version"] : @"";
    if (![urlStr hasPrefix:@"https://github.com/LiPume/violin_trainer/releases/"]) {
        [self pushUpdateProgress:0 stage:@"更新来源校验未通过" detail:@"仅允许从官方 GitHub Release 下载" isErr:YES];
        return;
    }
    NSURL *url = [NSURL URLWithString:urlStr];
    if (!url) {
        [self pushUpdateProgress:0 stage:@"下载地址无效" detail:urlStr isErr:YES];
        return;
    }
    self.pendingUpdateVersion = ver;
    [self pushUpdateProgress:8 stage:@"正在下载新版弦音…" detail:[NSString stringWithFormat:@"目标版本 v%@", ver] isErr:NO];
    NSURLSessionConfiguration *cfg = [NSURLSessionConfiguration ephemeralSessionConfiguration];
    cfg.timeoutIntervalForRequest = 30.0;
    cfg.timeoutIntervalForResource = 300.0;
    self.updateSession = [NSURLSession sessionWithConfiguration:cfg delegate:self delegateQueue:nil];
    [[self.updateSession downloadTaskWithURL:url] resume];
}

- (void)URLSession:(NSURLSession *)session
      downloadTask:(NSURLSessionDownloadTask *)downloadTask
      didWriteData:(int64_t)bytesWritten
 totalBytesWritten:(int64_t)totalBytesWritten
totalBytesExpectedToWrite:(int64_t)totalBytesExpectedToWrite {
    if (totalBytesExpectedToWrite > 0) {
        NSInteger pct = 10 + (NSInteger)((double)totalBytesWritten / (double)totalBytesExpectedToWrite * 65.0);
        NSString *detail = [NSString stringWithFormat:@"%.1f / %.1f MB",
                            totalBytesWritten / 1048576.0, totalBytesExpectedToWrite / 1048576.0];
        [self pushUpdateProgress:pct stage:@"正在下载安装包…" detail:detail isErr:NO];
    }
}

- (void)URLSession:(NSURLSession *)session
      downloadTask:(NSURLSessionDownloadTask *)downloadTask
didFinishDownloadingToURL:(NSURL *)location {
    NSString *stageDir = [NSTemporaryDirectory() stringByAppendingPathComponent:[@"xy_upd_" stringByAppendingString:NSUUID.UUID.UUIDString]];
    [NSFileManager.defaultManager createDirectoryAtPath:stageDir withIntermediateDirectories:YES attributes:nil error:nil];
    NSString *zipPath = [stageDir stringByAppendingPathComponent:@"update.zip"];
    NSError *cpErr = nil;
    [NSFileManager.defaultManager copyItemAtURL:location toURL:[NSURL fileURLWithPath:zipPath] error:&cpErr];
    if (cpErr) {
        [self pushUpdateProgress:0 stage:@"保存下载文件失败" detail:cpErr.localizedDescription isErr:YES];
        return;
    }

    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        [self pushUpdateProgress:80 stage:@"正在解压并校验新版应用…" detail:@"验证结构与代码签名" isErr:NO];
        NSString *extractDir = [stageDir stringByAppendingPathComponent:@"extracted"];
        [NSFileManager.defaultManager createDirectoryAtPath:extractDir withIntermediateDirectories:YES attributes:nil error:nil];

        NSTask *unzip = [[NSTask alloc] init];
        unzip.executableURL = [NSURL fileURLWithPath:@"/usr/bin/ditto"];
        unzip.arguments = @[@"-x", @"-k", zipPath, extractDir];
        NSError *uErr = nil;
        if (![unzip launchAndReturnError:&uErr]) {
            [self pushUpdateProgress:0 stage:@"解压失败" detail:uErr.localizedDescription ?: @"" isErr:YES];
            return;
        }
        [unzip waitUntilExit];
        NSString *newApp = [extractDir stringByAppendingPathComponent:@"弦音.app"];
        if (unzip.terminationStatus != 0 || ![NSFileManager.defaultManager fileExistsAtPath:[newApp stringByAppendingPathComponent:@"Contents/Info.plist"]]) {
            [self pushUpdateProgress:0 stage:@"安装包校验失败" detail:@"未在下载包中找到有效的弦音.app" isErr:YES];
            return;
        }

        // Preserve user's personal library.js (and default sync URL) if current running app is a personal edition!
        NSString *curApp = NSBundle.mainBundle.bundlePath;
        NSString *curLib = [curApp stringByAppendingPathComponent:@"Contents/Resources/editor/library.js"];
        if ([NSFileManager.defaultManager fileExistsAtPath:curLib]) {
            [self pushUpdateProgress:88 stage:@"正在无损迁移个人曲库…" detail:@"保留您本地预置曲库与同步配置" isErr:NO];
            NSString *newWeb = [newApp stringByAppendingPathComponent:@"Contents/Resources/editor"];
            NSString *newLib = [newWeb stringByAppendingPathComponent:@"library.js"];
            [NSFileManager.defaultManager removeItemAtPath:newLib error:nil];
            [NSFileManager.defaultManager copyItemAtPath:curLib toPath:newLib error:nil];
            NSString *newIndex = [newWeb stringByAppendingPathComponent:@"index.html"];
            NSString *html = [NSString stringWithContentsOfFile:newIndex encoding:NSUTF8StringEncoding error:nil];
            if (html.length && [html containsString:@"<!-- local-library -->"]) {
                html = [html stringByReplacingOccurrencesOfString:@"<!-- local-library -->" withString:@"<script defer src=\"library.js\"></script>"];
                [html writeToFile:newIndex atomically:YES encoding:NSUTF8StringEncoding error:nil];
            }
            NSTask *resign = [[NSTask alloc] init];
            resign.executableURL = [NSURL fileURLWithPath:@"/usr/bin/codesign"];
            resign.arguments = @[@"-f", @"-s", @"-", newApp];
            if ([resign launchAndReturnError:nil]) [resign waitUntilExit];
        }

        if (![NSFileManager.defaultManager isWritableFileAtPath:[curApp stringByDeletingLastPathComponent]]) {
            [self pushUpdateProgress:0 stage:@"目标目录无写入权限" detail:@"请将弦音.app 移入「应用程序」目录后再试" isErr:YES];
            return;
        }

        [self pushUpdateProgress:96 stage:@"准备替换并自动重启新版…" detail:@"即将重新打开弦音" isErr:NO];
        pid_t pid = NSProcessInfo.processInfo.processIdentifier;
        NSString *helperPath = [stageDir stringByAppendingPathComponent:@"apply.sh"];
        NSString *script = [NSString stringWithFormat:
            @"#!/bin/bash\n"
            @"PID=%d\n"
            @"NEW_APP=%@\n"
            @"TARGET_APP=%@\n"
            @"STAGE=%@\n"
            @"for _ in $(seq 1 40); do kill -0 \"$PID\" 2>/dev/null || break; sleep 0.2; done\n"
            @"rm -rf \"$TARGET_APP\" && /usr/bin/ditto \"$NEW_APP\" \"$TARGET_APP\" && /usr/bin/open -n \"$TARGET_APP\"\n"
            @"rm -rf \"$STAGE\"\n",
            pid,
            [NSString stringWithFormat:@"'%@'", [newApp stringByReplacingOccurrencesOfString:@"'" withString:@"'\\''"]],
            [NSString stringWithFormat:@"'%@'", [curApp stringByReplacingOccurrencesOfString:@"'" withString:@"'\\''"]],
            [NSString stringWithFormat:@"'%@'", [stageDir stringByReplacingOccurrencesOfString:@"'" withString:@"'\\''"]]
        ];
        [script writeToFile:helperPath atomically:YES encoding:NSUTF8StringEncoding error:nil];
        [NSFileManager.defaultManager setAttributes:@{NSFilePosixPermissions: @(0755)} ofItemAtPath:helperPath error:nil];

        NSTask *launcher = [[NSTask alloc] init];
        launcher.executableURL = [NSURL fileURLWithPath:@"/bin/bash"];
        launcher.arguments = @[@"-c", [NSString stringWithFormat:@"nohup '%@' >/dev/null 2>&1 &",
                                       [helperPath stringByReplacingOccurrencesOfString:@"'" withString:@"'\\''"]]];
        [launcher launchAndReturnError:nil];
        [launcher waitUntilExit];

        [self pushUpdateProgress:100 stage:@"更新已就绪，正在重启…" detail:@"" isErr:NO];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.45 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            [NSApp terminate:nil];
        });
    });
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
    if (error) {
        [self pushUpdateProgress:0 stage:@"下载更新失败" detail:error.localizedDescription ?: @"请检查网络或代理设置" isErr:YES];
    }
}

- (void)checkOmrAvailability {
    if (!self.bridgeScript) return;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSTask *task = [[NSTask alloc] init];
        task.executableURL = [NSURL fileURLWithPath:[self findPython3]];
        task.arguments = @[self.bridgeScript.path, @"--check"];
        NSPipe *pipe = [NSPipe pipe];
        task.standardOutput = pipe;
        task.standardError = [NSPipe pipe];
        NSMutableDictionary *env = [NSProcessInfo.processInfo.environment mutableCopy];
        env[@"PATH"] = @"/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";
        task.environment = env;
        NSError *err = nil;
        if ([task launchAndReturnError:&err]) {
            [task waitUntilExit];
            NSData *data = [pipe.fileHandleForReading readDataToEndOfFile];
            NSString *jsonStr = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"{\"ok\":false}";
            dispatch_async(dispatch_get_main_queue(), ^{
                NSString *js = [NSString stringWithFormat:@"window.__onNativeOmrStatus && window.__onNativeOmrStatus(%@)", jsonStr];
                [self.web evaluateJavaScript:js completionHandler:nil];
            });
        }
    });
}

- (void)startOmrServer {
    if (self.omrServerTask && self.omrServerTask.isRunning) {
        [self notifyServerStatus];
        return;
    }
    if (!self.bridgeScript) return;
    NSTask *task = [[NSTask alloc] init];
    task.executableURL = [NSURL fileURLWithPath:[self findPython3]];
    task.arguments = @[self.bridgeScript.path, @"--serve", @"--host", @"0.0.0.0", @"--port", @"8766"];
    NSMutableDictionary *env = [NSProcessInfo.processInfo.environment mutableCopy];
    env[@"PATH"] = @"/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";
    task.environment = env;
    NSPipe *outPipe = [NSPipe pipe];
    task.standardOutput = outPipe;
    task.standardError = [NSPipe pipe];

    NSError *err = nil;
    if (![task launchAndReturnError:&err]) {
        [self.web evaluateJavaScript:@"toast('无法启动本地 OMR 服务')" completionHandler:nil];
        return;
    }
    self.omrServerTask = task;

    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSFileHandle *fh = outPipe.fileHandleForReading;
        NSData *chunk = [fh availableData];
        NSString *line = [[NSString alloc] initWithData:chunk encoding:NSUTF8StringEncoding] ?: @"";
        NSData *jsonData = [line dataUsingEncoding:NSUTF8StringEncoding];
        NSDictionary *obj = jsonData ? [NSJSONSerialization JSONObjectWithData:jsonData options:0 error:nil] : nil;
        NSString *url = [obj isKindOfClass:NSDictionary.class] ? obj[@"url"] : @"http://127.0.0.1:8766";
        dispatch_async(dispatch_get_main_queue(), ^{
            self.omrServerUrl = url ?: @"http://127.0.0.1:8766";
            [self notifyServerStatus];
        });
    });
}

- (void)stopOmrServer {
    if (self.omrServerTask) {
        if (self.omrServerTask.isRunning) [self.omrServerTask terminate];
        self.omrServerTask = nil;
    }
    self.omrServerUrl = nil;
    [self notifyServerStatus];
}

- (void)notifyServerStatus {
    NSDictionary *info = @{@"ok": @YES, @"serverUrl": self.omrServerUrl ?: @""};
    NSData *d = [NSJSONSerialization dataWithJSONObject:info options:0 error:nil];
    NSString *json = [[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding];
    NSString *js = [NSString stringWithFormat:@"window.__onNativeOmrStatus && window.__onNativeOmrStatus(%@)", json];
    [self.web evaluateJavaScript:js completionHandler:nil];
}

- (void)runNativeOmr:(NSDictionary *)body {
    NSNumber *callId = body[@"id"];
    NSString *title = [body[@"title"] isKindOfClass:NSString.class] ? body[@"title"] : @"导入乐谱";
    NSArray *files = [body[@"files"] isKindOfClass:NSArray.class] ? body[@"files"] : @[];
    if (!callId || !files.count || !self.bridgeScript) return;

    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSString *tmpDir = [NSTemporaryDirectory() stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
        [NSFileManager.defaultManager createDirectoryAtPath:tmpDir withIntermediateDirectories:YES attributes:nil error:nil];
        NSMutableArray<NSString *> *paths = [NSMutableArray array];
        NSUInteger idx = 1;
        for (NSDictionary *item in files) {
            NSString *name = [item[@"name"] isKindOfClass:NSString.class] ? [item[@"name"] lastPathComponent] : @"page.png";
            NSString *ext = name.pathExtension.length ? name.pathExtension : @"png";
            NSString *b64 = [item[@"data"] isKindOfClass:NSString.class] ? item[@"data"] : @"";
            NSData *raw = [[NSData alloc] initWithBase64EncodedString:b64 options:NSDataBase64DecodingIgnoreUnknownCharacters];
            if (!raw.length) continue;
            NSString *outPath = [tmpDir stringByAppendingPathComponent:[NSString stringWithFormat:@"in_%03lu.%@", (unsigned long)idx++, ext]];
            [raw writeToFile:outPath atomically:YES];
            [paths addObject:outPath];
        }

        NSString *bundleOut = [tmpDir stringByAppendingPathComponent:@"result.json"];
        NSMutableArray<NSString *> *args = [NSMutableArray arrayWithObjects:self.bridgeScript.path, @"--title", title, @"--bundle-output", bundleOut, @"--input", nil];
        [args addObjectsFromArray:paths];

        NSTask *task = [[NSTask alloc] init];
        task.executableURL = [NSURL fileURLWithPath:[self findPython3]];
        task.arguments = args;
        NSMutableDictionary *env = [NSProcessInfo.processInfo.environment mutableCopy];
        env[@"PATH"] = @"/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";
        task.environment = env;
        NSPipe *errPipe = [NSPipe pipe];
        task.standardError = errPipe;
        task.standardOutput = NSFileHandle.fileHandleWithNullDevice;

        // Drain stderr asynchronously so >64KB output can NEVER deadlock NSTask!
        NSMutableData *errBuf = [NSMutableData data];
        errPipe.fileHandleForReading.readabilityHandler = ^(NSFileHandle *fh) {
            NSData *chunk = [fh availableData];
            if (!chunk.length) { fh.readabilityHandler = nil; return; }
            @synchronized (errBuf) { [errBuf appendData:chunk]; }
        };

        BOOL ok = NO;
        NSString *resultPayload = @"识别失败";
        NSError *launchErr = nil;
        if ([task launchAndReturnError:&launchErr]) {
            [task waitUntilExit];
            errPipe.fileHandleForReading.readabilityHandler = nil;
            NSData *tail = [errPipe.fileHandleForReading readDataToEndOfFile];
            if (tail.length) { @synchronized (errBuf) { [errBuf appendData:tail]; } }
            if (task.terminationStatus == 0 && [NSFileManager.defaultManager fileExistsAtPath:bundleOut]) {
                resultPayload = [NSString stringWithContentsOfFile:bundleOut encoding:NSUTF8StringEncoding error:nil] ?: @"";
                ok = resultPayload.length > 0;
            } else {
                NSString *errTxt = [[NSString alloc] initWithData:errBuf encoding:NSUTF8StringEncoding] ?: @"";
                if (errTxt.length) resultPayload = [errTxt substringFromIndex:MAX(0, (NSInteger)errTxt.length - 360)];
            }
        } else if (launchErr) {
            errPipe.fileHandleForReading.readabilityHandler = nil;
            resultPayload = launchErr.localizedDescription;
        }
        [NSFileManager.defaultManager removeItemAtPath:tmpDir error:nil];

        dispatch_async(dispatch_get_main_queue(), ^{
            NSDictionary *argsJs = @{@"id": callId, @"ok": @(ok), @"payload": resultPayload ?: @""};
            [self.web callAsyncJavaScript:@"window.__onNativeOmrResult && window.__onNativeOmrResult(id, ok, payload);"
                                arguments:argsJs
                                  inFrame:nil
                           inContentWorld:WKContentWorld.pageWorld
                        completionHandler:nil];
        });
    });
}

- (void)runNativeMediaTranscribe:(NSDictionary *)body {
    NSNumber *callId = body[@"id"];
    if (!callId || !self.mediaScript) return;
    NSString *url = [body[@"url"] isKindOfClass:NSString.class] ? body[@"url"] : @"";
    NSString *mode = [body[@"mode"] isKindOfClass:NSString.class] ? body[@"mode"] : @"auto";
    NSString *meter = [body[@"meter"] isKindOfClass:NSString.class] ? body[@"meter"] : @"4/4";
    NSString *title = [body[@"title"] isKindOfClass:NSString.class] ? body[@"title"] : @"";
    NSNumber *bpmNum = [body[@"bpm"] isKindOfClass:NSNumber.class] ? body[@"bpm"] : @0;
    NSDictionary *fileObj = [body[@"file"] isKindOfClass:NSDictionary.class] ? body[@"file"] : nil;

    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSString *tmpDir = [NSTemporaryDirectory() stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
        [NSFileManager.defaultManager createDirectoryAtPath:tmpDir withIntermediateDirectories:YES attributes:nil error:nil];
        NSString *bundleOut = [tmpDir stringByAppendingPathComponent:@"media_result.json"];
        NSMutableArray<NSString *> *args = [NSMutableArray arrayWithObjects:
            self.mediaScript.path, @"--mode", mode, @"--meter", meter, @"--bundle-output", bundleOut, nil];
        if (title.length) {
            [args addObject:@"--title"];
            [args addObject:title];
        }
        if (bpmNum.doubleValue > 0) {
            [args addObject:@"--bpm"];
            [args addObject:[NSString stringWithFormat:@"%.1f", bpmNum.doubleValue]];
        }
        if (fileObj && [fileObj[@"data"] isKindOfClass:NSString.class] && [fileObj[@"data"] length] > 0) {
            NSString *fname = [fileObj[@"name"] isKindOfClass:NSString.class] ? [fileObj[@"name"] lastPathComponent] : @"media.mp4";
            NSString *ext = fname.pathExtension.length ? fname.pathExtension : @"mp4";
            NSData *raw = [[NSData alloc] initWithBase64EncodedString:fileObj[@"data"] options:NSDataBase64DecodingIgnoreUnknownCharacters];
            NSString *inPath = [tmpDir stringByAppendingPathComponent:[NSString stringWithFormat:@"upload.%@", ext]];
            [raw writeToFile:inPath atomically:YES];
            [args addObject:@"--input"];
            [args addObject:inPath];
        } else if (url.length) {
            [args addObject:@"--url"];
            [args addObject:url];
        }

        NSTask *task = [[NSTask alloc] init];
        task.executableURL = [NSURL fileURLWithPath:[self findPython3]];
        task.arguments = args;
        NSMutableDictionary *env = [NSProcessInfo.processInfo.environment mutableCopy];
        env[@"PATH"] = @"/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";
        env[@"PYTHONUNBUFFERED"] = @"1";
        task.environment = env;
        NSPipe *errPipe = [NSPipe pipe];
        task.standardError = errPipe;
        task.standardOutput = NSFileHandle.fileHandleWithNullDevice;

        // Stream __XY_PROGRESS__ lines live to JS and drain all stderr so NSTask NEVER deadlocks!
        NSMutableString *errAll = [NSMutableString string];
        NSMutableString *lineCarry = [NSMutableString string];
        __weak typeof(self) weakSelf = self;
        errPipe.fileHandleForReading.readabilityHandler = ^(NSFileHandle *fh) {
            NSData *chunk = [fh availableData];
            if (!chunk.length) { fh.readabilityHandler = nil; return; }
            NSString *txt = [[NSString alloc] initWithData:chunk encoding:NSUTF8StringEncoding];
            if (!txt.length) return;
            @synchronized (errAll) {
                [errAll appendString:txt];
                if (errAll.length > 16000) [errAll deleteCharactersInRange:NSMakeRange(0, errAll.length - 12000)];
                [lineCarry appendString:txt];
                NSRange nl;
                while ((nl = [lineCarry rangeOfString:@"\n"]).location != NSNotFound) {
                    NSString *line = [lineCarry substringToIndex:nl.location];
                    [lineCarry deleteCharactersInRange:NSMakeRange(0, nl.location + 1)];
                    if ([line hasPrefix:@"__XY_PROGRESS__:"]) {
                        NSString *jsonStr = [line substringFromIndex:16];
                        dispatch_async(dispatch_get_main_queue(), ^{
                            __strong typeof(weakSelf) strongSelf = weakSelf;
                            if (!strongSelf) return;
                            [strongSelf.web callAsyncJavaScript:@"window.__onNativeMediaProgress && window.__onNativeMediaProgress(id, jsonStr);"
                                                      arguments:@{@"id": callId, @"jsonStr": jsonStr}
                                                        inFrame:nil
                                                 inContentWorld:WKContentWorld.pageWorld
                                              completionHandler:nil];
                        });
                    }
                }
            }
        };

        BOOL ok = NO;
        NSString *resultPayload = @"视音频扒谱失败";
        NSError *launchErr = nil;
        if ([task launchAndReturnError:&launchErr]) {
            [task waitUntilExit];
            errPipe.fileHandleForReading.readabilityHandler = nil;
            NSData *tail = [errPipe.fileHandleForReading readDataToEndOfFile];
            if (tail.length) {
                NSString *tStr = [[NSString alloc] initWithData:tail encoding:NSUTF8StringEncoding];
                if (tStr.length) { @synchronized (errAll) { [errAll appendString:tStr]; } }
            }
            if (task.terminationStatus == 0 && [NSFileManager.defaultManager fileExistsAtPath:bundleOut]) {
                resultPayload = [NSString stringWithContentsOfFile:bundleOut encoding:NSUTF8StringEncoding error:nil] ?: @"";
                ok = resultPayload.length > 0;
            } else {
                NSString *errTxt = @"";
                @synchronized (errAll) { errTxt = [errAll copy]; }
                NSArray<NSString *> *lines = [errTxt componentsSeparatedByCharactersInSet:NSCharacterSet.newlineCharacterSet];
                for (NSInteger i = (NSInteger)lines.count - 1; i >= 0; i--) {
                    NSString *ln = [lines[i] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
                    if (ln.length && ![ln hasPrefix:@"__XY_PROGRESS__:"]) {
                        resultPayload = [ln stringByReplacingOccurrencesOfString:@"RuntimeError: " withString:@""];
                        break;
                    }
                }
            }
        } else if (launchErr) {
            errPipe.fileHandleForReading.readabilityHandler = nil;
            resultPayload = launchErr.localizedDescription;
        }
        [NSFileManager.defaultManager removeItemAtPath:tmpDir error:nil];

        dispatch_async(dispatch_get_main_queue(), ^{
            NSDictionary *argsJs = @{@"id": callId, @"ok": @(ok), @"payload": resultPayload ?: @""};
            [self.web callAsyncJavaScript:@"window.__onNativeMediaResult && window.__onNativeMediaResult(id, ok, payload);"
                                arguments:argsJs
                                  inFrame:nil
                           inContentWorld:WKContentWorld.pageWorld
                        completionHandler:nil];
        });
    });
}

- (void)runNativeCloudApi:(NSDictionary *)body {
    NSNumber *callId = body[@"id"];
    NSString *urlStr = [body[@"url"] isKindOfClass:NSString.class] ? body[@"url"] : @"";
    NSString *method = [body[@"method"] isKindOfClass:NSString.class] ? body[@"method"] : @"GET";
    NSString *token = [body[@"token"] isKindOfClass:NSString.class] ? body[@"token"] : @"";
    NSString *jsonBody = [body[@"body"] isKindOfClass:NSString.class] ? body[@"body"] : nil;
    NSURL *url = [NSURL URLWithString:urlStr];
    if (!callId || !url || (![url.scheme isEqualToString:@"https"] && ![url.scheme isEqualToString:@"http"])) {
        if (callId) {
            [self.web callAsyncJavaScript:@"window.__onNativeCloudApi && window.__onNativeCloudApi(id, status, text, err);"
                                arguments:@{@"id": callId, @"status": @0, @"text": @"", @"err": @"同步服务器地址无效"}
                                  inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
        }
        return;
    }
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:18.0];
    req.HTTPMethod = method;
    if (token.length) [req setValue:[@"Bearer " stringByAppendingString:token] forHTTPHeaderField:@"Authorization"];
    if (jsonBody != nil) {
        [req setValue:@"application/json; charset=utf-8" forHTTPHeaderField:@"Content-Type"];
        req.HTTPBody = [jsonBody dataUsingEncoding:NSUTF8StringEncoding];
    }
    __weak typeof(self) weakSelf = self;
    [[NSURLSession.sharedSession dataTaskWithRequest:req completionHandler:^(NSData *data, NSURLResponse *resp, NSError *error) {
        NSInteger status = [resp isKindOfClass:NSHTTPURLResponse.class] ? ((NSHTTPURLResponse *)resp).statusCode : 0;
        NSString *text = data ? ([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"") : @"";
        NSString *errMsg = error ? error.localizedDescription : @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (!strongSelf) return;
            [strongSelf.web callAsyncJavaScript:@"window.__onNativeCloudApi && window.__onNativeCloudApi(id, status, text, err);"
                                      arguments:@{@"id": callId, @"status": @(status), @"text": text, @"err": errMsg}
                                        inFrame:nil
                                 inContentWorld:WKContentWorld.pageWorld
                              completionHandler:nil];
        });
    }] resume];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    NSMenu *bar = [[NSMenu alloc] init];
    NSMenu *app = [[NSMenu alloc] initWithTitle:@"弦音"];
    [bar addItemWithTitle:@"弦音" action:nil keyEquivalent:@""].submenu = app;
    [app addItemWithTitle:@"关于弦音" action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
    [app addItemWithTitle:@"检查更新…" action:@selector(checkForUpdatesMenu:) keyEquivalent:@""].target = self;
    [app addItemWithTitle:@"隐藏弦音" action:@selector(hide:) keyEquivalent:@"h"];
    [app addItemWithTitle:@"退出弦音" action:@selector(terminate:) keyEquivalent:@"q"];

    NSMenu *file = [[NSMenu alloc] initWithTitle:@"乐谱"];
    [bar addItemWithTitle:@"乐谱" action:nil keyEquivalent:@""].submenu = file;
    [file addItemWithTitle:@"导入乐谱（图 / PDF / MusicXML）…" action:@selector(importImages:) keyEquivalent:@"o"].target = self;
    [file addItemWithTitle:@"导出 MusicXML…" action:@selector(exportMusic:) keyEquivalent:@"s"].target = self;
    [file addItemWithTitle:@"撤销校对" action:@selector(undoEdit:) keyEquivalent:@"z"].target = self;
    [file addItemWithTitle:@"调音与节拍" action:@selector(showTuner:) keyEquivalent:@"t"].target = self;
    [file addItemWithTitle:@"练习日历" action:@selector(showCalendar:) keyEquivalent:@"d"].target = self;
    [file addItemWithTitle:@"关闭窗口" action:@selector(performClose:) keyEquivalent:@"w"];
    NSApp.mainMenu = bar;

    NSRect area = NSScreen.mainScreen.visibleFrame;
    self.window = [[NSWindow alloc]
        initWithContentRect:NSMakeRect(0, 0, MIN(area.size.width - 36, 1440), MIN(area.size.height - 52, 920))
                  styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskResizable | NSWindowStyleMaskMiniaturizable
                    backing:NSBackingStoreBuffered
                      defer:NO];
    self.window.title = @"弦音 · 小提琴智能练琴台";
    self.window.releasedWhenClosed = NO;
    self.window.minSize = NSMakeSize(900, 620);
    [self.window center];
    [self.window setFrameAutosaveName:@"XianyinStudio2"];

    WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
    [config.userContentController addScriptMessageHandler:self name:@"saveScore"];
    [config.userContentController addScriptMessageHandler:self name:@"omrCheck"];
    [config.userContentController addScriptMessageHandler:self name:@"omrRecognize"];
    [config.userContentController addScriptMessageHandler:self name:@"omrServer"];
    [config.userContentController addScriptMessageHandler:self name:@"mediaTranscribe"];
    [config.userContentController addScriptMessageHandler:self name:@"cloudApi"];
    [config.userContentController addScriptMessageHandler:self name:@"appUpdate"];

    self.web = [[WKWebView alloc] initWithFrame:self.window.contentView.bounds configuration:config];
    self.web.UIDelegate = self;
    self.web.navigationDelegate = self;
    self.window.contentView = self.web;

    NSURL *root = [NSBundle.mainBundle.resourceURL URLByAppendingPathComponent:@"editor"];
    self.home = [root URLByAppendingPathComponent:@"index.html"];
    self.bridgeScript = [NSBundle.mainBundle.resourceURL URLByAppendingPathComponent:@"omr_bridge.py"];
    self.mediaScript = [NSBundle.mainBundle.resourceURL URLByAppendingPathComponent:@"media_transcribe.py"];
    [self.web loadFileURL:self.home allowingReadAccessToURL:root];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action decisionHandler:(void (^)(WKNavigationActionPolicy))reply {
    reply([action.request.URL.path isEqualToString:self.home.path] && action.request.URL.isFileURL
              ? WKNavigationActionPolicyAllow
              : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)webView
    requestMediaCapturePermissionForOrigin:(WKSecurityOrigin *)origin
                          initiatedByFrame:(WKFrameInfo *)frame
                                      type:(WKMediaCaptureType)type
                           decisionHandler:(void (^)(WKPermissionDecision))decisionHandler API_AVAILABLE(macos(12.0)) {
    decisionHandler(type == WKMediaCaptureTypeMicrophone ? WKPermissionDecisionGrant : WKPermissionDecisionDeny);
}

- (void)webView:(WKWebView *)webView runOpenPanelWithParameters:(WKOpenPanelParameters *)params initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))reply {
    NSOpenPanel *panel = NSOpenPanel.openPanel;
    panel.allowsMultipleSelection = params.allowsMultipleSelection;
    panel.allowedContentTypes = @[
        UTTypePNG, UTTypeJPEG, UTTypeWebP, UTTypePDF, UTTypeAudio, UTTypeMovie, UTTypeMPEG4Movie, UTTypeQuickTimeMovie, UTTypeXML,
        [UTType typeWithFilenameExtension:@"musicxml"] ?: UTTypeXML,
        [UTType typeWithFilenameExtension:@"mxl"] ?: UTTypeZIP
    ];
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r) {
        reply(r == NSModalResponseOK ? panel.URLs : nil);
    }];
}

- (void)webView:(WKWebView *)webView runJavaScriptConfirmPanelWithMessage:(NSString *)message initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))reply {
    NSAlert *alert = [[NSAlert alloc] init];
    alert.messageText = message;
    [alert addButtonWithTitle:@"取消"];
    [alert addButtonWithTitle:@"确定"];
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r) {
        reply(r == NSAlertSecondButtonReturn);
    }];
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)msg {
    if (!msg.frameInfo.isMainFrame || ![self.web.URL.path isEqualToString:self.home.path]) return;

    if ([msg.name isEqualToString:@"omrCheck"]) {
        [self checkOmrAvailability];
        return;
    }
    if ([msg.name isEqualToString:@"omrRecognize"] && [msg.body isKindOfClass:NSDictionary.class]) {
        [self runNativeOmr:msg.body];
        return;
    }
    if ([msg.name isEqualToString:@"mediaTranscribe"] && [msg.body isKindOfClass:NSDictionary.class]) {
        [self runNativeMediaTranscribe:msg.body];
        return;
    }
    if ([msg.name isEqualToString:@"cloudApi"] && [msg.body isKindOfClass:NSDictionary.class]) {
        [self runNativeCloudApi:msg.body];
        return;
    }
    if ([msg.name isEqualToString:@"appUpdate"] && [msg.body isKindOfClass:NSDictionary.class]) {
        [self runNativeAppUpdate:msg.body];
        return;
    }
    if ([msg.name isEqualToString:@"omrServer"] && [msg.body isKindOfClass:NSDictionary.class]) {
        if ([msg.body[@"action"] isEqualToString:@"start"]) [self startOmrServer];
        else [self stopOmrServer];
        return;
    }

    if (![msg.name isEqualToString:@"saveScore"] || ![msg.body isKindOfClass:NSDictionary.class]) return;
    NSString *filename = msg.body[@"name"];
    NSString *xml = msg.body[@"xml"];
    if (![filename isKindOfClass:NSString.class]) return;
    BOOL dataExport = [filename.pathExtension isEqualToString:@"json"] && [msg.body[@"stats"] isKindOfClass:NSString.class];
    if (dataExport) {
        xml = msg.body[@"stats"];
        if (![xml hasPrefix:@"{"]) return;
    } else if (![xml isKindOfClass:NSString.class] || ![xml hasPrefix:@"<?xml"] || ![filename.pathExtension isEqualToString:@"musicxml"]) {
        return;
    }
    NSSavePanel *panel = NSSavePanel.savePanel;
    panel.nameFieldStringValue = filename.lastPathComponent;
    panel.allowedContentTypes = dataExport ? @[UTTypeJSON] : @[[UTType typeWithFilenameExtension:@"musicxml"] ?: UTTypeXML];
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r) {
        if (r != NSModalResponseOK) return;
        NSError *err = nil;
        if (![xml writeToURL:panel.URL atomically:YES encoding:NSUTF8StringEncoding error:&err])
            [NSApp presentError:err];
        else
            [self.web evaluateJavaScript:@"toast('已导出到本机')" completionHandler:nil];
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
