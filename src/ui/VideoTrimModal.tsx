import React from 'react';
import { Modal, Platform, StatusBar, View } from 'react-native';

import type { MergeSource } from '../UniversalVideoTrim.types';
import { getColors } from './theme';
import { VideoTrimmer, type VideoTrimmerProps } from './VideoTrimmer';

export type VideoTrimModalProps = Omit<VideoTrimmerProps, 'source'> & {
  visible: boolean;
  /** Video to edit (URI, URL or array of clips to join). When null/undefined the modal renders nothing. */
  source?: string | MergeSource[] | null;
  /** Close the modal automatically after a successful save. @default true */
  closeOnSave?: boolean;
  /**
   * Safe-area padding. Pass `useSafeAreaInsets()` from react-native-safe-area-context
   * for pixel-perfect notches; sensible defaults are used otherwise.
   */
  safeAreaInsets?: { top?: number; bottom?: number };
  /** @default 'slide' */
  animationType?: 'none' | 'slide' | 'fade';
};

const defaultInsets = () => {
  if (Platform.OS === 'ios') return { top: 54, bottom: 34 };
  if (Platform.OS === 'android') return { top: StatusBar.currentHeight ?? 24, bottom: 16 };
  return { top: 0, bottom: 0 };
};

/** Full-screen trim editor in a modal. */
export function VideoTrimModal(props: VideoTrimModalProps) {
  const { visible, source, closeOnSave = true, safeAreaInsets, animationType = 'slide', onSave, onCancel, ...rest } = props;
  const insets = { ...defaultInsets(), ...safeAreaInsets };
  const colors = getColors(rest.theme ?? 'dark', rest.accentColor);
  const [open, setOpen] = React.useState(visible);
  React.useEffect(() => setOpen(visible), [visible]);

  return (
    <Modal
      visible={open && !!source && (!Array.isArray(source) || source.length > 0)}
      animationType={animationType}
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={onCancel}
    >
      <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom }}>
        {source ? (
          <VideoTrimmer
            {...rest}
            source={source}
            onCancel={onCancel}
            onSave={(result) => {
              if (closeOnSave) setOpen(false);
              onSave?.(result);
            }}
          />
        ) : null}
      </View>
    </Modal>
  );
}
