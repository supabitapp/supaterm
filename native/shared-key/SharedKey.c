#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>
#include <stdint.h>
#include <string.h>

enum { KEY_BYTES = 32 };

static CFMutableDictionaryRef createQuery(CFStringRef group) {
  CFMutableDictionaryRef query = CFDictionaryCreateMutable(
      NULL, 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  CFDictionarySetValue(query, kSecClass, kSecClassGenericPassword);
  CFDictionarySetValue(query, kSecUseDataProtectionKeychain, kCFBooleanTrue);
  CFDictionarySetValue(query, kSecAttrAccessGroup, group);
  CFDictionarySetValue(query, kSecAttrService, CFSTR("Supaterm saved connections"));
  CFDictionarySetValue(query, kSecAttrAccount, CFSTR("key"));
  return query;
}

static OSStatus readKey(CFStringRef group, uint8_t *key) {
  CFMutableDictionaryRef query = createQuery(group);
  CFDictionarySetValue(query, kSecReturnData, kCFBooleanTrue);
  CFTypeRef data = NULL;
  OSStatus status = SecItemCopyMatching(query, &data);
  CFRelease(query);
  if (status != errSecSuccess) return status;
  if (CFDataGetLength(data) == KEY_BYTES) {
    memcpy(key, CFDataGetBytePtr(data), KEY_BYTES);
  } else {
    status = errSecDecode;
  }
  CFRelease(data);
  return status;
}

static OSStatus addKey(CFStringRef group, uint8_t *key) {
  OSStatus status = SecRandomCopyBytes(kSecRandomDefault, KEY_BYTES, key);
  if (status != errSecSuccess) return status;
  CFMutableDictionaryRef item = createQuery(group);
  CFDataRef data = CFDataCreate(NULL, key, KEY_BYTES);
  CFDictionarySetValue(item, kSecValueData, data);
  CFDictionarySetValue(item, kSecAttrAccessible, kSecAttrAccessibleAfterFirstUnlock);
  status = SecItemAdd(item, NULL);
  CFRelease(data);
  CFRelease(item);
  return status;
}

__attribute__((visibility("default"))) int32_t SupatermSharedKey(const char *accessGroup,
                                                                 uint8_t *key) {
  CFStringRef group = CFStringCreateWithCString(NULL, accessGroup, kCFStringEncodingUTF8);
  if (!group) return errSecParam;
  OSStatus status = readKey(group, key);
  if (status == errSecItemNotFound) status = addKey(group, key);
  if (status == errSecDuplicateItem) status = readKey(group, key);
  CFRelease(group);
  return status;
}
