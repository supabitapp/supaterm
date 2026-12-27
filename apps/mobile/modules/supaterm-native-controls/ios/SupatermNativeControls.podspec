Pod::Spec.new do |s|
  s.name           = 'SupatermNativeControls'
  s.version        = '1.0.0'
  s.summary        = 'Native UIKit controls for Supaterm mobile.'
  s.description    = 'UIKit-backed controls that match native iOS navigation chrome.'
  s.author         = 'Supaterm'
  s.homepage       = 'https://supaterm.com'
  s.platforms      = {
    :ios => '18.0',
  }
  s.source         = { :path => '.' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'Expo'
  s.dependency 'EXUpdates'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }
  s.resource_bundles = { 'SupatermNativeControlIcons' => ['Resources/Icons/pull-request*.png', 'Resources/Icons/issue*.png'] }
  s.source_files = '**/*.{h,m,mm,swift,hpp,cpp}'
end
