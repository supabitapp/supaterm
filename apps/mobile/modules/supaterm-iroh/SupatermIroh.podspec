Pod::Spec.new do |s|
  s.name = 'SupatermIroh'
  s.version = '1.0.0'
  s.summary = 'Peer-to-peer transport for Supaterm mobile.'
  s.homepage = 'https://supaterm.com'
  s.license = { :type => 'MIT' }
  s.author = { 'Supaterm' => 'hello@supaterm.com' }
  s.platforms = { :ios => '18.0' }
  s.source = { :path => '.' }
  s.source_files = 'ios/**/*.swift', 'Sources/IrohPipe/**/*.swift'
  s.vendored_frameworks = 'Vendor/SupatermIrohFFI.xcframework'
  s.frameworks = 'Network', 'Security', 'SystemConfiguration', 'UIKit'
  s.libraries = 'resolv', 'iconv'
  s.swift_version = '5.9'
  s.dependency 'ExpoModulesCore'
end
