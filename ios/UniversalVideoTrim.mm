#import "UniversalVideoTrim.h"

#import <React/RCTUtils.h>

#if __has_include(<UniversalVideoTrim/UniversalVideoTrim-Swift.h>)
#import <UniversalVideoTrim/UniversalVideoTrim-Swift.h>
#else
#import "UniversalVideoTrim-Swift.h"
#endif

@implementation UniversalVideoTrim {
  UniversalVideoTrimCore *_core;
}

RCT_EXPORT_MODULE(UniversalVideoTrim)

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

- (instancetype)init
{
  if (self = [super init]) {
    _core = [UniversalVideoTrimCore new];
    __weak UniversalVideoTrim *weakSelf = self;
    _core.emit = ^(NSString *name, NSDictionary<NSString *, id> *payload) {
      UniversalVideoTrim *strongSelf = weakSelf;
      if (!strongSelf) {
        return;
      }
      if ([name isEqualToString:@"onDownloadProgress"]) {
        [strongSelf emitOnDownloadProgress:payload];
      } else {
        [strongSelf emitOnTrimProgress:payload];
      }
    };
  }
  return self;
}

- (void)invalidate
{
  [_core invalidate];
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeUniversalVideoTrimSpecJSI>(params);
}

- (void)trim:(NSString *)uri
     options:(NSDictionary *)options
     resolve:(RCTPromiseResolveBlock)resolve
      reject:(RCTPromiseRejectBlock)reject
{
  [_core trim:uri options:options resolve:resolve reject:reject];
}

- (void)merge:(NSArray *)items
      options:(NSDictionary *)options
      resolve:(RCTPromiseResolveBlock)resolve
       reject:(RCTPromiseRejectBlock)reject
{
  [_core merge:items options:options resolve:resolve reject:reject];
}

- (void)cancelTrim:(NSString *)id resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve(@([_core cancelTrim:id]));
}

- (void)download:(NSString *)url
              id:(NSString *)id
         resolve:(RCTPromiseResolveBlock)resolve
          reject:(RCTPromiseRejectBlock)reject
{
  [_core download:url id:id resolve:resolve reject:reject];
}

- (void)getVideoInfo:(NSString *)uri resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_core getVideoInfo:uri resolve:resolve reject:reject];
}

- (void)isValidVideo:(NSString *)uri resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_core isValidVideo:uri resolve:resolve];
}

- (void)getThumbnails:(NSString *)uri
                times:(NSArray *)times
                width:(double)width
              quality:(double)quality
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject
{
  [_core getThumbnails:uri times:times width:width quality:quality resolve:resolve reject:reject];
}

- (void)pickVideo:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  dispatch_async(dispatch_get_main_queue(), ^{
    [self->_core pickVideoFrom:RCTPresentedViewController() resolve:resolve reject:reject];
  });
}

- (void)saveToGallery:(NSString *)uri
            albumName:(NSString *_Nullable)albumName
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject
{
  [_core saveToGallery:uri resolve:resolve reject:reject];
}

- (void)share:(NSString *)uri
        title:(NSString *_Nullable)title
      resolve:(RCTPromiseResolveBlock)resolve
       reject:(RCTPromiseRejectBlock)reject
{
  dispatch_async(dispatch_get_main_queue(), ^{
    [self->_core share:uri title:title from:RCTPresentedViewController() resolve:resolve reject:reject];
  });
}

- (void)listFiles:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve([_core listFiles]);
}

- (void)cleanFiles:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve(@([_core cleanFiles]));
}

- (void)deleteFile:(NSString *)uri resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve(@([_core deleteFile:uri]));
}

@end
