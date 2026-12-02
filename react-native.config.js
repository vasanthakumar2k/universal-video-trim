/** @type {import('@react-native-community/cli-types').UserDependencyConfig} */
module.exports = {
  dependency: {
    platforms: {
      android: {
        packageImportPath: 'import com.universalvideotrim.UniversalVideoTrimPackage;',
        packageInstance: 'new UniversalVideoTrimPackage()',
      },
      ios: {},
    },
  },
};
