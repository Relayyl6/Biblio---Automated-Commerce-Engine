import React, { useState, useEffect, useMemo } from 'react';
import { View, Text, ScrollView, Pressable, RefreshControl } from 'react-native';
import { useColorScheme } from 'nativewind';
import { useAlert } from '../src/store/alertStore';
import {
  Plus,
  PackageSearch,
  Edit2,
  Trash2,
  TrendingDown,
  Package,
  RefreshCw,
  ExternalLink,
  Check,
  MessageCircle,
} from 'lucide-react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { colors, shadows } from '../theme';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { SearchBar } from '../src/components/SearchBar';
import { StatusPill } from '../src/components/StatusPill';
import { SidePanel } from '../src/components/SidePanel';
import { PanelField } from '../src/components/PanelField';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import {
  useProducts,
  useAddProduct,
  useUpdateProduct,
  useDeleteProduct,
  useSyncWhatsAppCatalog,
  useStatusSettings,
  useVendorStatus,
} from '../src/api/client';
import { InventorySkeleton } from '../src/components/PulsingSkeleton';
import { InlineLoadingDots } from '../src/components/PulsingSkeleton';
import { sanitizeCurrencyInput, sanitizeIntegerInput, safeHaptics } from '../src/utils/sanitizers';

interface ProductForm {
  sku: string;
  name: string;
  price: string;
  floor: string;
  stock: string;
  category: string;
  description: string;
}

const EMPTY_FORM: ProductForm = {
  sku: '',
  name: '',
  price: '',
  floor: '',
  stock: '10',
  category: '',
  description: '',
};

export default function CRMScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ action?: string }>();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const alert = useAlert();

  const [searchQuery, setSearchQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'in_stock' | 'low' | 'out'>('all');
  const [panelVisible, setPanelVisible] = useState(false);
  const [editingSku, setEditingSku] = useState<string | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [pendingDeleteSku, setPendingDeleteSku] = useState<string | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  const { data: inventory, isLoading, refetch, isRefetching } = useProducts();
  const addMutation = useAddProduct();
  const updateMutation = useUpdateProduct();
  const deleteMutation = useDeleteProduct();
  const syncMutation = useSyncWhatsAppCatalog();
  const { data: statusSettings } = useStatusSettings();
  const { data: vendorStatus } = useVendorStatus();
  const isWhatsAppConnected =
    statusSettings?.settings?.session_status === 'connected' ||
    vendorStatus?.dbStatus === 'connected' ||
    vendorStatus?.connected === true;

  // Auto-open panel if navigated with action=add
  useEffect(() => {
    if (params.action === 'add') {
      openAddPanel();
    }
  }, [params.action]);

  const openAddPanel = () => {
    setEditingSku(null);
    setForm({
      ...EMPTY_FORM,
      sku: `SKU-${Date.now().toString().slice(-6)}`,
    });
    setSyncFeedback(null);
    setPanelVisible(true);
  };

  const openEditPanel = (item: any) => {
    setEditingSku(item.sku || item.id);
    setForm({
      sku: item.sku || item.id || '',
      name: item.name || '',
      price: item.price !== undefined && item.price !== null ? String(item.price) : '',
      floor: item.floor !== undefined && item.floor !== null ? String(item.floor) : '',
      stock: item.stock !== undefined && item.stock !== null ? String(item.stock) : '0',
      category: item.category || '',
      description: item.description || '',
    });
    setSyncFeedback(null);
    setPanelVisible(true);
  };

  const handleSave = async () => {
    if (!form.name.trim()) {
      alert.warning('Required Field', 'Please enter a product name.');
      return;
    }
    const numPrice = sanitizeCurrencyInput(form.price, 0);
    if (numPrice <= 0) {
      alert.warning('Invalid Price', 'Please enter a valid retail price in Naira.');
      return;
    }

    const cleanFloor = form.floor.trim() ? sanitizeCurrencyInput(form.floor, 0) : Math.round(numPrice * 0.85);
    if (cleanFloor > numPrice) {
      alert.warning('Invalid Floor Price', 'Floor price cannot exceed the retail price.');
      return;
    }

    const numStock = Math.max(0, sanitizeIntegerInput(form.stock, 0));

    try {
      if (editingSku) {
        await updateMutation.mutateAsync({
          sku: editingSku,
          name: form.name.trim(),
          price: numPrice,
          floor: cleanFloor,
          stock: numStock,
          category: form.category.trim() || 'General',
          description: form.description.trim(),
        });
      } else {
        await addMutation.mutateAsync({
          sku: form.sku || `SKU-${Date.now().toString().slice(-6)}`,
          name: form.name.trim(),
          price: numPrice,
          floor: cleanFloor,
          stock: numStock,
          category: form.category.trim() || 'General',
          description: form.description.trim() || undefined,
        });
      }
      setPanelVisible(false);
      setForm(EMPTY_FORM);
      alert.success('Product Saved', `"${form.name.trim()}" has been saved to your catalog.`);
    } catch (err: any) {
      alert.error('Save Failed', err?.response?.data?.error || err.message || 'Could not save product.');
    }
  };

  const handleDelete = async () => {
    if (!pendingDeleteSku) return;
    try {
      await deleteMutation.mutateAsync(pendingDeleteSku);
      setPendingDeleteSku(null);
      alert.success('Product Removed', 'Product has been permanently removed.');
    } catch (err: any) {
      alert.error('Delete Failed', err?.message || 'Could not delete product.');
    }
  };

  const handleSoftDelete = async () => {
    if (!pendingDeleteSku) return;
    try {
      const itemToArchive = inventory?.find((i: any) => (i.sku || i.id) === pendingDeleteSku);
      await updateMutation.mutateAsync({
        sku: pendingDeleteSku,
        stock: 0,
        active: false,
        description: `[ARCHIVED] ${itemToArchive?.description || ''}`.trim(),
      });
      setPendingDeleteSku(null);
      alert.success('Product Archived', 'Item has been soft-deleted and hidden from live WhatsApp negotiation.');
    } catch (err: any) {
      alert.error('Archive Failed', err?.response?.data?.error || err?.message || 'Could not archive product.');
    }
  };

  const handleSyncWhatsApp = async () => {
    setSyncFeedback(null);
    try {
      const res = await syncMutation.mutateAsync();
      setSyncFeedback(`Successfully synced catalog! ${res?.inserted || res?.synced || ''} items updated.`);
    } catch (err: any) {
      setSyncFeedback(err?.response?.data?.error || 'WhatsApp catalog not linked yet. Connect your number first.');
    }
  };

  if (isLoading) {
    return (
      <View style={{ backgroundColor: c.bg }} className="flex-1 pt-10">
        <InventorySkeleton count={6} />
      </View>
    );
  }

  const safeInventory = useMemo(() => (Array.isArray(inventory) ? inventory : []), [inventory]);
  const stockCounts = useMemo(() => {
    let inStock = 0;
    let low = 0;
    let out = 0;
    for (const item of safeInventory) {
      const qty = Number(item?.stock ?? item?.quantity ?? 0);
      if (qty <= 0) out += 1;
      else if (qty <= 5) { low += 1; inStock += 1; }
      else inStock += 1;
    }
    return { all: safeInventory.length, in_stock: inStock, low, out };
  }, [safeInventory]);

  const q = searchQuery.toLowerCase();
  const filteredInventory = safeInventory.filter((item: any) => {
    const matchesQuery =
      String(item?.name || '').toLowerCase().includes(q) ||
      String(item?.category || '').toLowerCase().includes(q) ||
      String(item?.sku || '').toLowerCase().includes(q);
    if (!matchesQuery) return false;
    const qty = Number(item?.stock ?? item?.quantity ?? 0);
    if (stockFilter === 'out') return qty <= 0;
    if (stockFilter === 'low') return qty > 0 && qty <= 5;
    if (stockFilter === 'in_stock') return qty > 0;
    return true;
  });

  return (
    <View style={{ backgroundColor: c.bg }} className="flex-1">
      <ScreenHeader
        title="Inventory & CRM"
        rightAction={
          <Pressable
            onPress={() => { safeHaptics.impact(); openAddPanel(); }}
            style={{ backgroundColor: c.accent, ...shadows.sm }}
            className="w-10 h-10 rounded-full items-center justify-center active:opacity-80"
          >
            <Plus size={20} color="#FFFFFF" />
          </Pressable>
        }
      />
      <View className="px-4 mb-2">
        <SearchBar value={searchQuery} onChangeText={setSearchQuery} placeholder="Search SKUs, categories, items..." variant="pill" />
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ maxHeight: 42 }}
        className="mb-2"
        contentContainerStyle={{ paddingHorizontal: 16, gap: 8, alignItems: 'center' }}
      >
        {([
          { key: 'all', label: `All (${stockCounts.all})` },
          { key: 'in_stock', label: `In Stock (${stockCounts.in_stock})` },
          { key: 'low', label: `Low (${stockCounts.low})` },
          { key: 'out', label: `Out (${stockCounts.out})` },
        ] as const).map((pill) => {
          const active = stockFilter === pill.key;
          return (
            <Pressable
              key={pill.key}
              onPress={() => { safeHaptics.impact(); setStockFilter(pill.key); }}
              style={{
                backgroundColor: active ? c.accent : c.surface,
                borderColor: active ? c.accent : c.border,
              }}
              className="px-3.5 py-1.5 rounded-full border active:opacity-75"
            >
              <Text style={{ color: active ? '#FFFFFF' : c.textSecondary }} className="text-xs font-bold">
                {pill.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView
        className="flex-1 pt-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 110 }}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => { void refetch(); }}
            tintColor={c.accent}
            colors={[c.accent]}
          />
        }
      >
        {syncFeedback && !panelVisible && (
          <View
            style={{
              backgroundColor: syncFeedback.includes('Success') ? c.settledTint : c.alertTint,
              borderColor: syncFeedback.includes('Success') ? c.settled : c.alert,
            }}
            className="mx-4 mb-3 p-3 rounded-xl border"
          >
            <Text
              style={{ color: syncFeedback.includes('Success') ? c.settled : c.alert }}
              className="text-xs font-semibold"
            >
              {syncFeedback}
            </Text>
          </View>
        )}

        <View className="px-4 mb-4 flex-row justify-between items-center">
          <Text style={{ color: c.textSecondary }} className="text-sm font-bold uppercase tracking-wider">
            Catalog Details
          </Text>
          <Text style={{ color: c.textTertiary }} className="text-xs font-semibold">
            {filteredInventory.length} Items
          </Text>
        </View>

        {filteredInventory.length === 0 ? (
          <View className="mx-4 p-5 rounded-[28px] border border-dashed items-center justify-center mt-4" style={{ borderColor: c.border, backgroundColor: c.surface }}>
            <View style={{ backgroundColor: c.accentSoft }} className="w-14 h-14 rounded-2xl items-center justify-center mb-4">
              <Package size={28} color={c.accent} />
            </View>
            <Text style={{ color: c.textPrimary }} className="text-lg font-bold text-center mb-1">
              {stockFilter === 'all' && !searchQuery ? 'Your Catalog is Empty' : 'No Matching Products'}
            </Text>
            <Text style={{ color: c.textSecondary }} className="text-xs text-center mb-6 leading-relaxed px-4">
              {stockFilter === 'all' && !searchQuery
                ? 'Add your products manually or connect your WhatsApp Business account to auto-import your entire store.'
                : 'Try clearing your search or switching back to All items.'}
            </Text>

            <View className="w-full flex-row" style={{ gap: 10 }}>
              <Pressable
                onPress={openAddPanel}
                style={{ backgroundColor: c.accent }}
                className="flex-1 py-3.5 rounded-2xl items-center justify-center flex-row active:opacity-80"
              >
                <Plus size={16} color="#FFFFFF" />
                <Text style={{ color: '#FFFFFF' }} className="font-bold text-xs ml-1.5">
                  Add Manually
                </Text>
              </Pressable>

              <Pressable
                onPress={isWhatsAppConnected ? handleSyncWhatsApp : () => router.push('/(tabs)/more')}
                disabled={syncMutation.isPending}
                style={{ backgroundColor: c.settledTint, borderColor: c.settled }}
                className="flex-1 py-3.5 rounded-2xl border items-center justify-center flex-row active:opacity-80"
              >
                {syncMutation.isPending ? (
                  <InlineLoadingDots color={c.settled} />
                ) : (
                  <>
                    <MessageCircle size={16} color={c.settled} />
                    <Text style={{ color: c.settled }} className="font-bold text-xs ml-2">
                      {isWhatsAppConnected ? 'Sync WhatsApp' : 'Link WhatsApp'}
                    </Text>
                  </>
                )}
              </Pressable>
            </View>
          </View>
        ) : (
          filteredInventory.map((item: any, index: number) => {
            const stock = item.stock ?? item.quantity ?? 0;
            const isLowStock = stock <= 5;
            const isOutOfStock = stock === 0;
            const tone = isOutOfStock ? 'danger' : isLowStock ? 'warning' : 'success';
            const label = isOutOfStock ? 'Out of Stock' : `${stock} in stock`;
            const isWhatsApp = item.source === 'whatsapp';
            const retailPrice = Number(item.price || 0);
            const floorPrice = Number(item.floor || retailPrice * 0.85 || 0);
            const wiggleRoom = Math.max(0, retailPrice - floorPrice);

            return (
              <Animated.View key={item.sku || item.id || index} entering={FadeInDown.delay(Math.min(index, 8) * 35).springify()}>
                <View style={{ backgroundColor: c.surface, borderColor: c.border, ...shadows.sm }} className="mx-4 mb-4 p-5 rounded-[24px] border">
                  <View className="flex-row justify-between items-start mb-2">
                    <View className="flex-1 pr-3">
                      <View className="flex-row items-center mb-1">
                        <Text style={{ color: c.textPrimary }} className="text-lg font-bold tracking-tight mr-2">
                          {item.name}
                        </Text>
                        {isWhatsApp && (
                          <View style={{ backgroundColor: c.settledTint }} className="px-2 py-0.5 rounded-full flex-row items-center">
                            <MessageCircle size={10} color={c.settled} />
                            <Text style={{ color: c.settled }} className="text-[10px] font-bold ml-1">WA</Text>
                          </View>
                        )}
                      </View>
                      <Text style={{ color: c.textSecondary }} className="text-xs font-semibold uppercase tracking-wider">
                        {item.category || 'General'}
                      </Text>
                    </View>

                    <View className="flex-row">
                      <Pressable
                        onPress={() => openEditPanel(item)}
                        style={{ backgroundColor: c.surfaceAlt }}
                        className="w-9 h-9 rounded-full items-center justify-center active:opacity-70 mr-2"
                      >
                        <Edit2 size={14} color={c.textPrimary} />
                      </Pressable>
                      <Pressable
                        onPress={() => setPendingDeleteSku(item.sku || item.id)}
                        style={{ backgroundColor: c.dangerSoft }}
                        className="w-9 h-9 rounded-full items-center justify-center active:opacity-70"
                      >
                        <Trash2 size={14} color={c.danger} />
                      </Pressable>
                    </View>
                  </View>

                  <View className="flex-row items-center flex-wrap mb-4" style={{ gap: 8 }}>
                    <StatusPill label={label} tone={tone} />
                    {wiggleRoom > 0 && (
                      <StatusPill label={`Room ₦${wiggleRoom.toLocaleString()}`} tone="neutral" />
                    )}
                    {isLowStock && !isOutOfStock && (
                      <Text style={{ color: c.textTertiary }} className="text-xs font-medium">
                        Restock Soon
                      </Text>
                    )}
                  </View>

                  <View style={{ borderTopWidth: 1, borderTopColor: c.border }} className="pt-3 flex-row justify-between">
                    <View>
                      <Text style={{ color: c.textTertiary }} className="text-[10px] font-bold uppercase tracking-wider mb-0.5">
                        Retail Price
                      </Text>
                      <Text style={{ color: c.textPrimary, fontVariant: ['tabular-nums'] }} className="text-base font-bold">
                        ₦{retailPrice.toLocaleString()}
                      </Text>
                    </View>
                    <View className="items-end">
                      <View className="flex-row items-center mb-0.5">
                        <Text style={{ color: c.danger }} className="text-[10px] font-bold uppercase tracking-wider mr-1">
                          Absolute Floor
                        </Text>
                        <TrendingDown size={12} color={c.danger} />
                      </View>
                      <Text style={{ color: c.textPrimary, fontVariant: ['tabular-nums'] }} className="text-base font-bold">
                        ₦{floorPrice.toLocaleString()}
                      </Text>
                    </View>
                  </View>
                </View>
              </Animated.View>
            );
          })
        )}
      </ScrollView>

      {/* Add / Edit Product Side Panel */}
      <SidePanel
        visible={panelVisible}
        onClose={() => setPanelVisible(false)}
        title={editingSku ? 'Edit Product' : 'Add New Product'}
        subtitle={
          editingSku
            ? 'Update pricing floors, stock, or description.'
            : 'Fill in details below to instantly add to your live catalog.'
        }
      >
        <View className="mb-2">
          {/* Primary Product Information Fields */}
          <PanelField
            label="Product Name"
            value={form.name}
            onChangeText={(v) => setForm((f) => ({ ...f, name: v }))}
            placeholder="e.g. Ankara Floral Wrap Dress"
          />

          <PanelField
            label="Retail Price (₦)"
            value={form.price}
            onChangeText={(v) => setForm((f) => ({ ...f, price: v }))}
            placeholder="e.g. 25000"
            keyboardType="numeric"
            helper="The standard customer-facing price."
          />

          <PanelField
            label="Absolute Floor Price (₦)"
            value={form.floor}
            onChangeText={(v) => setForm((f) => ({ ...f, floor: v }))}
            placeholder="e.g. 20000"
            keyboardType="numeric"
            helper="The lowest price AI Negotiator can grant VIP customers."
          />

          <PanelField
            label="Stock Quantity"
            value={form.stock}
            onChangeText={(v) => setForm((f) => ({ ...f, stock: v }))}
            placeholder="e.g. 15"
            keyboardType="numeric"
            helper="Available units. At 0, AI marks item as out-of-stock."
          />

          <PanelField
            label="Category"
            value={form.category}
            onChangeText={(v) => setForm((f) => ({ ...f, category: v }))}
            placeholder="e.g. Fabrics, Shoes, Accessories"
          />

          <PanelField
            label="SKU Identifier (Optional)"
            value={form.sku}
            onChangeText={(v) => setForm((f) => ({ ...f, sku: v }))}
            placeholder="e.g. SKU-10492"
            helper="Auto-generated if left unchanged."
          />

          <PanelField
            label="Description (Optional)"
            value={form.description}
            onChangeText={(v) => setForm((f) => ({ ...f, description: v }))}
            placeholder="Brief product notes or selling points"
          />

          <Pressable
            onPress={handleSave}
            disabled={addMutation.isPending || updateMutation.isPending}
            style={{ backgroundColor: c.accent }}
            className="py-3.5 rounded-2xl items-center justify-center active:opacity-80 mt-3 mb-6"
          >
            {addMutation.isPending || updateMutation.isPending ? (
              <InlineLoadingDots color="#FFFFFF" />
            ) : (
              <Text style={{ color: '#FFFFFF' }} className="font-bold text-sm">
                {editingSku ? 'Save Changes' : 'Add to Catalog'}
              </Text>
            )}
          </Pressable>

          {/* Secondary / Optional WhatsApp Catalog Import */}
          {!editingSku && (
            <View
              style={{ backgroundColor: c.settledTint, borderColor: c.border }}
              className="p-4 rounded-2xl border mb-6"
            >
              <View className="flex-row items-center mb-1.5">
                <MessageCircle size={16} color={c.settled} />
                <Text style={{ color: c.textPrimary }} className="font-bold text-xs ml-2">
                  Already have a WhatsApp Business Catalog?
                </Text>
              </View>
              <Text style={{ color: c.textSecondary }} className="text-[11px] leading-relaxed mb-3">
                Auto-import existing catalog items and photos directly from your connected WhatsApp number.
              </Text>

              <View className="flex-row" style={{ gap: 8 }}>
                <Pressable
                  onPress={handleSyncWhatsApp}
                  disabled={syncMutation.isPending}
                  style={{ backgroundColor: c.settled }}
                  className="flex-1 py-2 rounded-xl flex-row items-center justify-center active:opacity-80"
                >
                  {syncMutation.isPending ? (
                    <InlineLoadingDots color="#FFFFFF" />
                  ) : (
                    <>
                      <RefreshCw size={12} color="#FFFFFF" />
                      <Text className="text-white text-xs font-bold ml-1.5">Sync Catalog</Text>
                    </>
                  )}
                </Pressable>

                <Pressable
                  onPress={() => {
                    setPanelVisible(false);
                    router.push('/(tabs)/more');
                  }}
                  style={{ backgroundColor: c.surfaceAlt }}
                  className="px-3 py-2 rounded-xl flex-row items-center justify-center active:opacity-80"
                >
                  <Text style={{ color: c.textPrimary }} className="text-xs font-semibold mr-1">
                    Link Device
                  </Text>
                  <ExternalLink size={11} color={c.textTertiary} />
                </Pressable>
              </View>

              {syncFeedback && (
                <Text
                  style={{ color: syncFeedback.includes('Success') ? c.settled : c.alert }}
                  className="text-xs mt-2 font-medium"
                >
                  {syncFeedback}
                </Text>
              )}
            </View>
          )}
        </View>
      </SidePanel>

      {/* Delete Confirmation Dialog with Soft-Delete / Archive support */}
      <ConfirmDialog
        visible={pendingDeleteSku !== null}
        title="Remove Product"
        message="Choose whether to archive this product (hides from WhatsApp catalog while preserving past sales data) or permanently delete it."
        itemName={inventory?.find((i: any) => (i.sku || i.id) === pendingDeleteSku)?.name || pendingDeleteSku || undefined}
        confirmLabel="Permanently Delete"
        softDeleteLabel="Archive (Keep History)"
        onSoftDelete={handleSoftDelete}
        onConfirm={handleDelete}
        onCancel={() => setPendingDeleteSku(null)}
      />
    </View>
  );
}
