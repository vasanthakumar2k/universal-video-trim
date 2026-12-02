#import "UniversalVideoTrimPlayerView.h"

#import <AVFoundation/AVFoundation.h>

#import <react/renderer/components/UniversalVideoTrimSpec/ComponentDescriptors.h>
#import <react/renderer/components/UniversalVideoTrimSpec/EventEmitters.h>
#import <react/renderer/components/UniversalVideoTrimSpec/Props.h>
#import <react/renderer/components/UniversalVideoTrimSpec/RCTComponentViewHelpers.h>

#import <React/RCTConversions.h>

using namespace facebook::react;

static void *kStatusContext = &kStatusContext;
static void *kTimeControlContext = &kTimeControlContext;

@interface UniversalVideoTrimPlayerView () <RCTUniversalVideoTrimPlayerViewViewProtocol>
@end

@implementation UniversalVideoTrimPlayerView {
  AVPlayer *_player;
  AVPlayerLayer *_playerLayer;
  AVPlayerItem *_item;
  id _timeObserver;
  NSString *_source;
  double _progressInterval;
  BOOL _loadedSent;
  BOOL _wasPlaying;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider
{
  return concreteComponentDescriptorProvider<UniversalVideoTrimPlayerViewComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const UniversalVideoTrimPlayerViewProps>();
    _props = defaultProps;
    _progressInterval = 0.05;
    self.backgroundColor = UIColor.blackColor;
    self.clipsToBounds = YES;

    _player = [AVPlayer new];
    _player.actionAtItemEnd = AVPlayerActionAtItemEndPause;
    _player.automaticallyWaitsToMinimizeStalling = NO;
    _playerLayer = [AVPlayerLayer playerLayerWithPlayer:_player];
    _playerLayer.videoGravity = AVLayerVideoGravityResizeAspect;
    [self.layer addSublayer:_playerLayer];
    [_player addObserver:self forKeyPath:@"timeControlStatus" options:NSKeyValueObservingOptionNew context:kTimeControlContext];
    [self installTimeObserver];

    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(itemDidEnd:)
                                                 name:AVPlayerItemDidPlayToEndTimeNotification
                                               object:nil];
  }
  return self;
}

- (void)dealloc
{
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  [self removeItemObservers];
  if (_timeObserver) {
    [_player removeTimeObserver:_timeObserver];
  }
  [_player removeObserver:self forKeyPath:@"timeControlStatus" context:kTimeControlContext];
  [_player pause];
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  _playerLayer.frame = self.bounds;
  [CATransaction commit];
}

#pragma mark - Props

- (void)updateProps:(Props::Shared const &)props oldProps:(Props::Shared const &)oldProps
{
  const auto &newProps = *std::static_pointer_cast<UniversalVideoTrimPlayerViewProps const>(props);
  const auto &prevProps = *std::static_pointer_cast<UniversalVideoTrimPlayerViewProps const>(_props);

  NSString *source = newProps.source.empty() ? nil : [NSString stringWithUTF8String:newProps.source.c_str()];
  if (!(source == _source || [source isEqualToString:_source])) {
    [self setSource:source];
  }
  if (newProps.resizeMode != prevProps.resizeMode || !oldProps) {
    _playerLayer.videoGravity =
        newProps.resizeMode == "cover" ? AVLayerVideoGravityResizeAspectFill : AVLayerVideoGravityResizeAspect;
  }
  _player.muted = newProps.muted;
  if (newProps.progressInterval != _progressInterval) {
    _progressInterval = MAX(0.016, newProps.progressInterval);
    [self installTimeObserver];
  }
  [super updateProps:props oldProps:oldProps];
}

- (void)setSource:(NSString *)source
{
  _source = source;
  _loadedSent = NO;
  [self removeItemObservers];
  [_player pause];
  if (source.length == 0) {
    [_player replaceCurrentItemWithPlayerItem:nil];
    return;
  }
  NSURL *url = [source hasPrefix:@"/"] ? [NSURL fileURLWithPath:source] : [NSURL URLWithString:source];
  if (!url) {
    [self emitError:@"Invalid video URI"];
    return;
  }
  AVURLAsset *asset = [AVURLAsset URLAssetWithURL:url options:@{AVURLAssetPreferPreciseDurationAndTimingKey : @YES}];
  _item = [AVPlayerItem playerItemWithAsset:asset];
  [_item addObserver:self forKeyPath:@"status" options:NSKeyValueObservingOptionNew context:kStatusContext];
  [_player replaceCurrentItemWithPlayerItem:_item];
}

- (void)removeItemObservers
{
  if (_item) {
    [_item removeObserver:self forKeyPath:@"status" context:kStatusContext];
    _item = nil;
  }
}

- (void)installTimeObserver
{
  if (_timeObserver) {
    [_player removeTimeObserver:_timeObserver];
    _timeObserver = nil;
  }
  __weak UniversalVideoTrimPlayerView *weakSelf = self;
  _timeObserver = [_player addPeriodicTimeObserverForInterval:CMTimeMakeWithSeconds(_progressInterval, 600)
                                                        queue:dispatch_get_main_queue()
                                                   usingBlock:^(CMTime time) {
                                                     [weakSelf emitProgress:CMTimeGetSeconds(time)];
                                                   }];
}

#pragma mark - Commands

- (void)handleCommand:(const NSString *)commandName args:(const NSArray *)args
{
  RCTUniversalVideoTrimPlayerViewHandleCommand(self, commandName, args);
}

- (void)play
{
  if (_item && CMTIME_IS_NUMERIC(_item.duration) &&
      CMTimeCompare(_player.currentTime, _item.duration) >= 0) {
    [_player seekToTime:kCMTimeZero toleranceBefore:kCMTimeZero toleranceAfter:kCMTimeZero];
  }
  [_player play];
}

- (void)pause
{
  [_player pause];
}

- (void)seek:(double)time
{
  CMTime target = CMTimeMakeWithSeconds(MAX(0, time), 600);
  __weak UniversalVideoTrimPlayerView *weakSelf = self;
  [_player seekToTime:target
      toleranceBefore:kCMTimeZero
       toleranceAfter:kCMTimeZero
    completionHandler:^(BOOL finished) {
      if (finished) {
        dispatch_async(dispatch_get_main_queue(), ^{
          UniversalVideoTrimPlayerView *strongSelf = weakSelf;
          if (strongSelf) {
            [strongSelf emitProgress:CMTimeGetSeconds(strongSelf->_player.currentTime)];
          }
        });
      }
    }];
}

#pragma mark - Observers

- (void)observeValueForKeyPath:(NSString *)keyPath
                      ofObject:(id)object
                        change:(NSDictionary<NSKeyValueChangeKey, id> *)change
                       context:(void *)context
{
  if (context == kStatusContext) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [self itemStatusChanged];
    });
  } else if (context == kTimeControlContext) {
    dispatch_async(dispatch_get_main_queue(), ^{
      BOOL playing = self->_player.timeControlStatus != AVPlayerTimeControlStatusPaused;
      if (playing != self->_wasPlaying) {
        self->_wasPlaying = playing;
        [self emitPlaying:playing];
        if (!playing) {
          [self emitProgress:CMTimeGetSeconds(self->_player.currentTime)];
        }
      }
    });
  } else {
    [super observeValueForKeyPath:keyPath ofObject:object change:change context:context];
  }
}

- (void)itemStatusChanged
{
  if (!_item) {
    return;
  }
  if (_item.status == AVPlayerItemStatusFailed) {
    [self emitError:_item.error.localizedDescription ?: @"Playback error"];
    return;
  }
  if (_item.status != AVPlayerItemStatusReadyToPlay || _loadedSent) {
    return;
  }
  _loadedSent = YES;
  CGSize size = _item.presentationSize;
  if (_eventEmitter) {
    UniversalVideoTrimPlayerViewEventEmitter::OnLoad event{};
    event.duration = CMTimeGetSeconds(_item.duration);
    event.width = size.width;
    event.height = size.height;
    std::static_pointer_cast<UniversalVideoTrimPlayerViewEventEmitter const>(_eventEmitter)->onLoad(event);
  }
}

- (void)itemDidEnd:(NSNotification *)notification
{
  if (notification.object != _item || !_eventEmitter) {
    return;
  }
  UniversalVideoTrimPlayerViewEventEmitter::OnEnd event{};
  event.currentTime = CMTimeGetSeconds(_player.currentTime);
  std::static_pointer_cast<UniversalVideoTrimPlayerViewEventEmitter const>(_eventEmitter)->onEnd(event);
}

#pragma mark - Events

- (void)emitProgress:(double)seconds
{
  if (!_eventEmitter || isnan(seconds)) {
    return;
  }
  UniversalVideoTrimPlayerViewEventEmitter::OnProgress event{};
  event.currentTime = seconds;
  std::static_pointer_cast<UniversalVideoTrimPlayerViewEventEmitter const>(_eventEmitter)->onProgress(event);
}

- (void)emitPlaying:(BOOL)playing
{
  if (!_eventEmitter) {
    return;
  }
  UniversalVideoTrimPlayerViewEventEmitter::OnPlayingChange event{};
  event.playing = playing;
  std::static_pointer_cast<UniversalVideoTrimPlayerViewEventEmitter const>(_eventEmitter)->onPlayingChange(event);
}

- (void)emitError:(NSString *)message
{
  if (!_eventEmitter) {
    return;
  }
  UniversalVideoTrimPlayerViewEventEmitter::OnError event{};
  event.message = std::string([message UTF8String]);
  std::static_pointer_cast<UniversalVideoTrimPlayerViewEventEmitter const>(_eventEmitter)->onError(event);
}

@end

