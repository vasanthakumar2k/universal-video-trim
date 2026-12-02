require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name         = 'UniversalVideoTrim'
  s.version      = package['version']
  s.summary      = 'Zero-dependency, frame-accurate video trimming for React Native'
  s.description  = package['description']
  s.license      = package['license']
  s.author       = package['author']
  s.homepage     = package['homepage']
  s.platforms    = { :ios => '15.1' }
  s.swift_version = '5.9'
  s.source       = { :git => 'https://github.com/vasanthakumar2k/universal-video-trim.git', :tag => s.version.to_s }

  s.source_files = 'ios/**/*.{h,m,mm,swift}'
  s.frameworks   = 'AVFoundation', 'Photos', 'PhotosUI', 'UniformTypeIdentifiers'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  # React Native New Architecture (codegen, TurboModule, Fabric) dependencies.
  install_modules_dependencies(s)
end
