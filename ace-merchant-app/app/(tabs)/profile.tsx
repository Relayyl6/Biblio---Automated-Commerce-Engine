import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  TextInput,
  StatusBar,
  RefreshControl,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  Camera,
  CheckCircle2,
  ChevronRight,
  Globe,
  ShieldCheck,
  WifiOff,
  RotateCcw,
} from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { colors, radius } from '../../theme';
import {
  useMerchantConfig,
  useUpdateMerchantConfig,
  useUploadProfilePhoto,
  useDeleteProfilePhoto,
} from '../../src/api/client';
import { useAlert } from '../../src/store/alertStore';
import { Avatar } from '../../src/components/Avatar';
import { InlineLoadingDots, ProfileSkeleton } from '../../src/components/PulsingSkeleton';
import { safeHaptics, sanitizeDisplayPhone } from '../../src/utils/sanitizers';

const LANGUAGES = [
  { id: 'english', label: 'English' },
  { id: 'pidgin', label: 'Pidgin' },
  { id: 'yoruba', label: 'Yoruba' },
  { id: 'hausa', label: 'Hausa' },
  { id: 'igbo', label: 'Igbo' },
] as const;

/**
 * Profile Tab (Part 2):
 * Box-free layout in three sections: You · Your business · Your Biblo.
 * Uses allowed offline profile cache; never shows API tokens or secrets.
 */
export default function ProfileScreen() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const insets = useSafeAreaInsets();
  const alert = useAlert();

  const { data: config, isLoading, isError, isRefetching, refetch } = useMerchantConfig();
  const updateConfig = useUpdateMerchantConfig();
  const uploadPhoto = useUploadProfilePhoto();
  const deletePhoto = useDeleteProfilePhoto();

  const [showPhotoMenu, setShowPhotoMenu] = useState(false);
  const [optimisticPhotoUri, setOptimisticPhotoUri] = useState<string | null>(null);
  const [failedBase64, setFailedBase64] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [showBusinessDetails, setShowBusinessDetails] = useState(false);

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [storeName, setStoreName] = useState('');
  const [businessType, setBusinessType] = useState('');
  const [businessDesc, setBusinessDesc] = useState('');
  const [cityArea, setCityArea] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState('english');

  // Optional business details used by Biblo when answering shoppers
  const [deliveryAreas, setDeliveryAreas] = useState('');
  const [paymentMethods, setPaymentMethods] = useState('');
  const [returnPolicy, setReturnPolicy] = useState('');
  const [toneGuide, setToneGuide] = useState('');

  const hydrateFields = (src: any) => {
    if (!src) return;
    setFirstName(src.owner_first_name || '');
    setLastName(src.owner_last_name || '');
    setStoreName(src.name || '');
    setBusinessType(src.business_type || 'Retail');
    setBusinessDesc(src.business_description || '');
    setCityArea(src.city_area || '');
    setPreferredLanguage(src.preferred_language || src.dialect || 'english');
    setDeliveryAreas(src.delivery_notes || src.delivery_info || '');
    setPaymentMethods(src.accepted_payment_methods || 'Bank transfer & Paystack');
    setReturnPolicy(src.return_policy || src.business_policies || '');
    setToneGuide(src.tone_guide || '');
  };

  useEffect(() => {
    if (config && !editing) {
      hydrateFields(config);
    }
  }, [config, editing]);

  const displayName = useMemo(() => {
    const full = `${firstName} ${lastName}`.trim();
    return full || storeName || 'Your Shop';
  }, [firstName, lastName, storeName]);

  const missingPrompts = useMemo(() => {
    const items: string[] = [];
    if (!config?.profile_photo_url && !optimisticPhotoUri) items.push('a shop photo');
    if (!config?.city_area) items.push('your city & area');
    if (!config?.return_policy && !config?.business_policies) items.push('your return policy');
    return items.slice(0, 2);
  }, [config, optimisticPhotoUri]);

  if (isLoading && !config) {
    return (
      <View
        style={{ backgroundColor: c.bg, paddingTop: Math.max(insets.top, StatusBar.currentHeight || 0) }}
        className="flex-1"
      >
        <ProfileSkeleton />
      </View>
    );
  }

  const processPickedAsset = async (result: ImagePicker.ImagePickerResult) => {
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    setShowPhotoMenu(false);
    setOptimisticPhotoUri(asset.uri);
    setFailedBase64(null);

    if (!asset.base64) {
      alert.error('Photo Error', 'Could not read image data. Please try another photo.');
      setOptimisticPhotoUri(null);
      return;
    }

    try {
      await uploadPhoto.mutateAsync(asset.base64);
      setOptimisticPhotoUri(null);
      alert.success('Photo Updated', 'Your profile photo was compressed and saved.');
    } catch (e: any) {
      setFailedBase64(asset.base64);
      alert.error('Upload Failed', e?.response?.data?.error || e?.message || 'Could not upload photo. Tap Retry above.');
    }
  };

  const handleTakePhoto = async () => {
    safeHaptics.impact();
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      alert.warning('Camera Permission Needed', 'Allow camera access only when taking your profile photo.');
      return;
    }
    const res = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.5,
      base64: true,
      exif: false, // Strip GPS & location metadata before upload
    });
    await processPickedAsset(res);
  };

  const handleChooseLibrary = async () => {
    safeHaptics.impact();
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.5,
      base64: true,
      exif: false,
    });
    await processPickedAsset(res);
  };

  const handleRemovePhoto = async () => {
    safeHaptics.impact();
    setShowPhotoMenu(false);
    setOptimisticPhotoUri(null);
    setFailedBase64(null);
    try {
      await deletePhoto.mutateAsync();
      alert.info('Photo Removed', 'Showing your initials instead.');
    } catch (e: any) {
      alert.error('Remove Failed', e?.message || 'Could not remove profile photo.');
    }
  };

  const handleSaveProfile = async () => {
    if (!storeName.trim()) {
      alert.warning('Business Name Required', 'Please enter your business name.');
      return;
    }
    try {
      await updateConfig.mutateAsync({
        ownerFirstName: firstName.trim(),
        ownerLastName: lastName.trim(),
        name: storeName.trim(),
        businessType: businessType.trim() || undefined,
        businessDescription: businessDesc.trim() || undefined,
        cityArea: cityArea.trim() || undefined,
        preferredLanguage,
        dialect: ['pidgin', 'yoruba', 'hausa', 'igbo', 'english'].includes(preferredLanguage)
          ? preferredLanguage
          : 'english',
        deliveryInfo: deliveryAreas.trim() || undefined,
        deliveryNotes: deliveryAreas.trim() || undefined,
        acceptedPaymentMethods: paymentMethods.trim() || undefined,
        returnPolicy: returnPolicy.trim() || undefined,
        businessPolicies: returnPolicy.trim() || undefined,
        toneGuide: toneGuide.trim() || undefined,
      });
      setEditing(false);
      alert.success('Profile Saved', 'Your profile and assistant business details are up to date.');
    } catch (e: any) {
      alert.error('Save Failed', e?.response?.data?.error || e?.message || 'Could not save profile.');
    }
  };

  const activePhotoUrl = optimisticPhotoUri || config?.profile_photo_url || null;
  const memberSince = config?.created_at
    ? new Date(config.created_at).toLocaleDateString('en-NG', { month: 'short', year: 'numeric' })
    : 'Recently';

  return (
    <View
      style={{
        backgroundColor: c.bg,
        paddingTop: Math.max(insets.top, StatusBar.currentHeight || 0) + 4,
      }}
      className="flex-1"
    >
      <ScrollView
        className="flex-1 px-5"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 120 }}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={() => { void refetch(); }} tintColor={c.accent} />
        }
      >
        {/* Offline cached notice */}
        {isError && (
          <Pressable
            onPress={() => refetch()}
            className="flex-row items-center justify-between py-2.5 border-b mb-2 min-h-[44px]"
            style={{ borderBottomColor: c.border }}
          >
            <View className="flex-row items-center flex-1 mr-2">
              <WifiOff size={15} color={c.review} style={{ marginRight: 8 }} />
              <Text style={{ color: c.review }} className="text-xs font-medium">
                Offline — showing saved profile (may be out of date)
              </Text>
            </View>
            <RotateCcw size={14} color={c.accent} />
          </Pressable>
        )}

        {/* Header Row + Edit/Save Controls */}
        <View className="flex-row items-center justify-between pt-2 pb-3">
          <Text style={{ color: c.textPrimary }} className="text-2xl font-bold tracking-tight">
            Profile
          </Text>
          {!editing ? (
            <Pressable
              onPress={() => {
                safeHaptics.impact();
                setEditing(true);
              }}
              className="px-3 py-2 min-h-[44px] justify-center"
            >
              <Text style={{ color: c.accent }} className="font-bold text-sm">
                Edit profile
              </Text>
            </Pressable>
          ) : (
            <View className="flex-row items-center gap-3">
              <Pressable
                onPress={() => {
                  hydrateFields(config);
                  setEditing(false);
                }}
                className="px-2 py-2 min-h-[44px] justify-center"
              >
                <Text style={{ color: c.textSecondary }} className="font-semibold text-sm">
                  Discard
                </Text>
              </Pressable>
              <Pressable
                onPress={handleSaveProfile}
                disabled={updateConfig.isPending}
                style={{ backgroundColor: c.accent, borderRadius: radius.pill }}
                className="px-4 py-2 min-h-[44px] justify-center"
              >
                {updateConfig.isPending ? (
                  <InlineLoadingDots color="#FFFFFF" />
                ) : (
                  <Text className="text-white font-bold text-sm">Save</Text>
                )}
              </Pressable>
            </View>
          )}
        </View>

        {/* Quiet Finish-Your-Profile Prompt */}
        {missingPrompts.length > 0 && !editing && (
          <Pressable
            onPress={() => setEditing(true)}
            className="py-2.5 border-b mb-2 flex-row items-center justify-between min-h-[44px]"
            style={{ borderBottomColor: c.border }}
          >
            <Text style={{ color: c.textSecondary }} className="text-xs flex-1">
              Finish your profile: add <Text style={{ color: c.accent, fontWeight: '600' }}>{missingPrompts.join(' and ')}</Text>
            </Text>
            <ChevronRight size={15} color={c.accent} />
          </Pressable>
        )}

        {/* ── Section 1: YOU ── */}
        <View className="pt-4 pb-5 border-b" style={{ borderBottomColor: c.border }}>
          <Text style={{ color: c.textTertiary }} className="text-xs font-bold uppercase tracking-wider mb-4">
            You
          </Text>

          <View className="flex-row items-center mb-4">
            <Pressable
              onPress={() => {
                safeHaptics.impact();
                setShowPhotoMenu(!showPhotoMenu);
              }}
              accessibilityRole="button"
              accessibilityLabel="Change profile photo"
              className="mr-4 active:opacity-80"
            >
              <Avatar name={displayName} photoUrl={activePhotoUrl} size={72} />
              <View
                style={{
                  position: 'absolute',
                  bottom: 0,
                  right: 0,
                  backgroundColor: c.accent,
                  borderColor: c.bg,
                  borderWidth: 2,
                }}
                className="w-7 h-7 rounded-full items-center justify-center"
              >
                <Camera size={13} color="#FFFFFF" />
              </View>
            </Pressable>

            <View className="flex-1">
              <Text style={{ color: c.textPrimary }} className="text-xl font-bold" numberOfLines={1}>
                {displayName}
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-[13px] mt-1">
                Tap photo to update · Your photo is private to your account
              </Text>
              {failedBase64 && (
                <Pressable
                  onPress={async () => {
                    try {
                      await uploadPhoto.mutateAsync(failedBase64);
                      setFailedBase64(null);
                      setOptimisticPhotoUri(null);
                      alert.success('Photo Uploaded', 'Saved cleanly.');
                    } catch {}
                  }}
                  className="mt-1.5"
                >
                  <Text style={{ color: c.alert }} className="text-xs font-bold">
                    Upload failed — Tap to retry
                  </Text>
                </Pressable>
              )}
            </View>
          </View>

          {showPhotoMenu && (
            <View className="pb-3 mb-3 border-b" style={{ borderBottomColor: c.border }}>
              <View className="flex-row flex-wrap gap-2">
                <Pressable
                  onPress={handleTakePhoto}
                  style={{ backgroundColor: c.accent }}
                  className="px-3.5 py-2.5 rounded-full min-h-[44px] justify-center"
                >
                  <Text className="text-white text-xs font-bold">Take photo</Text>
                </Pressable>
                <Pressable
                  onPress={handleChooseLibrary}
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="px-3.5 py-2.5 rounded-full min-h-[44px] justify-center"
                >
                  <Text style={{ color: c.textPrimary }} className="text-xs font-bold">Choose from library</Text>
                </Pressable>
                {activePhotoUrl && (
                  <Pressable
                    onPress={handleRemovePhoto}
                    style={{ backgroundColor: c.alertTint }}
                    className="px-3.5 py-2.5 rounded-full min-h-[44px] justify-center"
                  >
                    <Text style={{ color: c.alert }} className="text-xs font-bold">Remove photo</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}

          {editing ? (
            <View className="flex-row gap-3 mb-3">
              <View className="flex-1">
                <Text style={{ color: c.textTertiary }} className="text-xs mb-1">First name</Text>
                <TextInput
                  style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                  className="px-3 py-2.5 text-sm font-semibold min-h-[44px]"
                  value={firstName}
                  onChangeText={setFirstName}
                  placeholder="First name"
                  placeholderTextColor={c.textTertiary}
                />
              </View>
              <View className="flex-1">
                <Text style={{ color: c.textTertiary }} className="text-xs mb-1">Last name</Text>
                <TextInput
                  style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                  className="px-3 py-2.5 text-sm font-semibold min-h-[44px]"
                  value={lastName}
                  onChangeText={setLastName}
                  placeholder="Last name"
                  placeholderTextColor={c.textTertiary}
                />
              </View>
            </View>
          ) : null}

          {/* Verified Phone & Email */}
          <Pressable
            onPress={() =>
              alert.info(
                'Changing Phone or Email',
                'Changing your sign-in phone or email requires fresh OTP verification because your sign-in session is bound to it.',
              )
            }
            className="py-2.5 flex-row items-center justify-between min-h-[44px]"
          >
            <View>
              <Text style={{ color: c.textTertiary }} className="text-xs">Phone</Text>
              <Text style={{ color: c.textPrimary }} className="text-sm font-semibold mt-0.5">
                {sanitizeDisplayPhone(config?.contact_phone) ||
                  sanitizeDisplayPhone(config?.support_phone) ||
                  sanitizeDisplayPhone(config?.phone_number_id) ||
                  'Not added'}
              </Text>
            </View>
            <View className="flex-row items-center">
              <CheckCircle2 size={14} color={config?.phone_verified ? c.settled : c.textTertiary} style={{ marginRight: 4 }} />
              <Text style={{ color: config?.phone_verified ? c.settled : c.textTertiary }} className="text-xs font-semibold">
                {config?.phone_verified ? 'Verified' : 'Verify'}
              </Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => router.push('/settings/profile' as any)}
            className="py-2.5 flex-row items-center justify-between min-h-[44px]"
          >
            <View className="flex-1 pr-2">
              <Text style={{ color: c.textTertiary }} className="text-xs">Email</Text>
              <Text style={{ color: c.textPrimary }} className="text-sm font-semibold mt-0.5" numberOfLines={1}>
                {config?.support_email || 'Tap to link sign-in email'}
              </Text>
            </View>
            <View className="flex-row items-center">
              <CheckCircle2 size={14} color={config?.email_verified ? c.settled : config?.support_email ? c.review : c.textTertiary} style={{ marginRight: 4 }} />
              <Text style={{ color: config?.email_verified ? c.settled : config?.support_email ? c.review : c.textTertiary }} className="text-xs font-semibold">
                {config?.email_verified ? 'Verified' : config?.support_email ? 'Verify' : 'Add'}
              </Text>
            </View>
          </Pressable>
        </View>

        {/* ── Section 2: YOUR BUSINESS ── */}
        <View className="pt-5 pb-5 border-b" style={{ borderBottomColor: c.border }}>
          <Text style={{ color: c.textTertiary }} className="text-xs font-bold uppercase tracking-wider mb-3">
            Your business
          </Text>

          {editing ? (
            <View style={{ gap: 12 }}>
              <View>
                <Text style={{ color: c.textTertiary }} className="text-xs mb-1">Business name</Text>
                <TextInput
                  style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                  className="px-3 py-2.5 text-sm font-semibold min-h-[44px]"
                  value={storeName}
                  onChangeText={setStoreName}
                  placeholder="e.g. Kemi Ankara House"
                  placeholderTextColor={c.textTertiary}
                />
              </View>
              <View>
                <Text style={{ color: c.textTertiary }} className="text-xs mb-1">Business type</Text>
                <TextInput
                  style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                  className="px-3 py-2.5 text-sm font-semibold min-h-[44px]"
                  value={businessType}
                  onChangeText={setBusinessType}
                  placeholder="Fashion, Electronics, Food..."
                  placeholderTextColor={c.textTertiary}
                />
              </View>
              <View>
                <Text style={{ color: c.textTertiary }} className="text-xs mb-1">What you sell</Text>
                <TextInput
                  style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                  className="px-3 py-2.5 text-sm font-semibold min-h-[44px]"
                  value={businessDesc}
                  onChangeText={setBusinessDesc}
                  placeholder="Ready-to-wear Ankara bags and shoes"
                  placeholderTextColor={c.textTertiary}
                />
              </View>
              <View>
                <Text style={{ color: c.textTertiary }} className="text-xs mb-1">Location (City & Area)</Text>
                <TextInput
                  style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                  className="px-3 py-2.5 text-sm font-semibold min-h-[44px]"
                  value={cityArea}
                  onChangeText={setCityArea}
                  placeholder="e.g. Yaba, Lagos"
                  placeholderTextColor={c.textTertiary}
                />
              </View>
              <View>
                <Text style={{ color: c.textTertiary }} className="text-xs mb-1.5">Preferred assistant language</Text>
                <View className="flex-row flex-wrap gap-2">
                  {LANGUAGES.map((lang) => {
                    const active = preferredLanguage === lang.id;
                    return (
                      <Pressable
                        key={lang.id}
                        onPress={() => setPreferredLanguage(lang.id)}
                        style={{
                          backgroundColor: active ? c.accent : c.surfaceAlt,
                          borderRadius: radius.pill,
                        }}
                        className="px-3.5 py-2 min-h-[44px] justify-center"
                      >
                        <Text style={{ color: active ? '#FFFFFF' : c.textPrimary }} className="text-xs font-bold">
                          {lang.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </View>
          ) : (
            <View style={{ gap: 10 }}>
              <View className="py-1">
                <Text style={{ color: c.textTertiary }} className="text-xs">Business & Category</Text>
                <Text style={{ color: c.textPrimary }} className="text-base font-semibold mt-0.5">
                  {storeName || 'Not set'} · {businessType || 'General Retail'}
                </Text>
                {!!businessDesc && (
                  <Text style={{ color: c.textSecondary }} className="text-xs mt-0.5">
                    {businessDesc}
                  </Text>
                )}
              </View>
              <View className="flex-row justify-between py-1">
                <View>
                  <Text style={{ color: c.textTertiary }} className="text-xs">Location</Text>
                  <Text style={{ color: c.textPrimary }} className="text-sm font-semibold mt-0.5">
                    {cityArea || 'Add city & area'}
                  </Text>
                </View>
                <View className="items-end">
                  <Text style={{ color: c.textTertiary }} className="text-xs">Language</Text>
                  <View className="flex-row items-center mt-0.5">
                    <Globe size={13} color={c.accent} style={{ marginRight: 4 }} />
                    <Text style={{ color: c.textPrimary }} className="text-sm font-semibold capitalize">
                      {preferredLanguage}
                    </Text>
                  </View>
                </View>
              </View>
            </View>
          )}

          {/* Optional Business Details sub-section */}
          <Pressable
            onPress={() => setShowBusinessDetails(!showBusinessDetails)}
            className="mt-3 py-3 border-t flex-row items-center justify-between min-h-[44px]"
            style={{ borderTopColor: c.border }}
          >
            <View className="flex-1 pr-2">
              <Text style={{ color: c.textPrimary }} className="text-sm font-semibold">
                Optional details Biblo tells customers
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-[13px] mt-0.5">
                Delivery areas, payment methods, return policy & tone
              </Text>
            </View>
            <ChevronRight size={16} color={c.textTertiary} />
          </Pressable>

          {showBusinessDetails && (
            <View className="pt-2 pb-1" style={{ gap: 10 }}>
              <View>
                <Text style={{ color: c.textTertiary }} className="text-xs mb-1">
                  Delivery areas (Optional — prevents Biblo guessing delivery reach)
                </Text>
                <TextInput
                  style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                  className="px-3 py-2.5 text-sm min-h-[44px]"
                  value={deliveryAreas}
                  onChangeText={(t) => {
                    setDeliveryAreas(t);
                    if (!editing) setEditing(true);
                  }}
                  placeholder="Lagos Mainland & Island same-day, Abuja 2 days"
                  placeholderTextColor={c.textTertiary}
                />
              </View>
              <View>
                <Text style={{ color: c.textTertiary }} className="text-xs mb-1">
                  Accepted payment methods (Optional — answers "how do I pay?")
                </Text>
                <TextInput
                  style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                  className="px-3 py-2.5 text-sm min-h-[44px]"
                  value={paymentMethods}
                  onChangeText={(t) => {
                    setPaymentMethods(t);
                    if (!editing) setEditing(true);
                  }}
                  placeholder="Bank transfer, Paystack, Pay on delivery"
                  placeholderTextColor={c.textTertiary}
                />
              </View>
              <View>
                <Text style={{ color: c.textTertiary }} className="text-xs mb-1">
                  Return policy (Optional — protects you during disputes)
                </Text>
                <TextInput
                  style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                  className="px-3 py-2.5 text-sm min-h-[44px]"
                  value={returnPolicy}
                  onChangeText={(t) => {
                    setReturnPolicy(t);
                    if (!editing) setEditing(true);
                  }}
                  placeholder="48h exchange for unworn items with receipt"
                  placeholderTextColor={c.textTertiary}
                />
              </View>
              <View>
                <Text style={{ color: c.textTertiary }} className="text-xs mb-1">
                  Assistant tone (Optional — how Biblo sounds to buyers)
                </Text>
                <TextInput
                  style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                  className="px-3 py-2.5 text-sm min-h-[44px]"
                  value={toneGuide}
                  onChangeText={(t) => {
                    setToneGuide(t);
                    if (!editing) setEditing(true);
                  }}
                  placeholder="Warm, polite, crisp Lagos trader"
                  placeholderTextColor={c.textTertiary}
                />
              </View>
            </View>
          )}
        </View>

        {/* ── Section 3: YOUR BIBLO ── */}
        <View className="pt-5">
          <Text style={{ color: c.textTertiary }} className="text-xs font-bold uppercase tracking-wider mb-3">
            Your Biblo
          </Text>

          <Pressable
            onPress={() => router.push('/settings/plan' as any)}
            className="py-3 border-b flex-row items-center justify-between min-h-[48px]"
            style={{ borderBottomColor: c.border }}
          >
            <View>
              <Text style={{ color: c.textPrimary }} className="text-base font-semibold capitalize">
                {config?.subscription_tier || 'Starter'} Plan
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-[13px] mt-0.5">
                Member since {memberSince}
              </Text>
            </View>
            <View className="flex-row items-center">
              <ShieldCheck size={16} color={c.settled} style={{ marginRight: 6 }} />
              <ChevronRight size={16} color={c.textTertiary} />
            </View>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}
