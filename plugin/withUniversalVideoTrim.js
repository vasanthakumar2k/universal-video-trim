const { withInfoPlist, createRunOncePlugin } = require('expo/config-plugins');

const pkg = require('../package.json');

const PHOTOS = 'Allow $(PRODUCT_NAME) to access your videos so you can trim them.';
const SAVE_PHOTOS = 'Allow $(PRODUCT_NAME) to save trimmed videos to your Photos.';

/**
 * @param {import('expo/config').ExpoConfig} config
 * @param {{ photosPermission?: string | false, savePhotosPermission?: string | false }} [props]
 */
const withUniversalVideoTrim = (config, props = {}) => {
  return withInfoPlist(config, (cfg) => {
    const plist = cfg.modResults;
    if (props.photosPermission !== false) {
      plist.NSPhotoLibraryUsageDescription =
        props.photosPermission || plist.NSPhotoLibraryUsageDescription || PHOTOS;
    }
    if (props.savePhotosPermission !== false) {
      plist.NSPhotoLibraryAddUsageDescription =
        props.savePhotosPermission || plist.NSPhotoLibraryAddUsageDescription || SAVE_PHOTOS;
    }
    return cfg;
  });
};

module.exports = createRunOncePlugin(withUniversalVideoTrim, pkg.name, pkg.version);
