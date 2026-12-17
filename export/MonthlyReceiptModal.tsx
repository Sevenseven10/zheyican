import { createElement, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { appConfig } from '../config/appConfig';
import type { Meal } from '../domain/meal';
import { isIosSafari, saveRenderedPng } from './canvasUtils';
import { buildMonthlyReceiptData, buildReceiptFilename, listReceiptMonths } from './monthlyReceiptLogic';
import { renderMonthlyReceiptToImage } from './renderMonthlyReceipt';
import type { RenderedImageResult } from './renderMonthlyReceipt';

type Props = {
  visible: boolean;
  meals: Meal[];
  onClose: () => void;
};

const PAPER = '#F3F2ED';
const INK = '#20211F';
const cssDimension = (value: string) => value as unknown as number;
const webHeaderInset: ViewStyle = Platform.OS === 'web'
  ? { paddingTop: cssDimension('max(74px, calc(22px + env(safe-area-inset-top)))') }
  : {};
const webFooterInset: ViewStyle = Platform.OS === 'web'
  ? { paddingBottom: cssDimension('max(24px, calc(12px + env(safe-area-inset-bottom)))') }
  : {};

export function MonthlyReceiptModal({ visible, meals, onClose }: Props) {
  const monthOptions = useMemo(() => listReceiptMonths(meals), [meals]);
  const [selectedYearMonth, setSelectedYearMonth] = useState<string>(() => monthOptions[0]?.yearMonth ?? '');
  const [selectedFeaturedId, setSelectedFeaturedId] = useState<string | null | undefined>(undefined);
  const [rendered, setRendered] = useState<RenderedImageResult | null>(null);
  const [rendering, setRendering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  useEffect(() => {
    if (!visible) return;
    const latest = monthOptions[0]?.yearMonth ?? '';
    setSelectedYearMonth((current) => (
      monthOptions.some((option) => option.yearMonth === current) ? current : latest
    ));
    setSelectedFeaturedId(undefined);
    setStatusMessage('');
  }, [visible, monthOptions]);

  const receiptData = useMemo(
    () => buildMonthlyReceiptData(meals, selectedYearMonth || monthOptions[0]?.yearMonth || '', selectedFeaturedId),
    [meals, selectedYearMonth, monthOptions, selectedFeaturedId],
  );

  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    let cancelled = false;
    setRendering(true);
    setStatusMessage('');
    void renderMonthlyReceiptToImage(receiptData)
      .then((result) => {
        if (!cancelled) setRendered(result);
      })
      .catch((error) => {
        if (!cancelled) {
          setRendered(null);
          setStatusMessage(error instanceof Error ? error.message : '小票生成失败，请重试。');
        }
      })
      .finally(() => {
        if (!cancelled) setRendering(false);
      });
    return () => { cancelled = true; };
  }, [visible, receiptData]);

  const currentMonthIndex = monthOptions.findIndex((item) => item.yearMonth === receiptData.yearMonth);
  const canPrevMonth = currentMonthIndex >= 0 && currentMonthIndex < monthOptions.length - 1;
  const canNextMonth = currentMonthIndex > 0;

  const selectMonth = (yearMonth: string) => {
    setSelectedYearMonth(yearMonth);
    setSelectedFeaturedId(undefined);
    setStatusMessage('');
  };

  const handleSave = async () => {
    if (!rendered || saving) return;
    setSaving(true);
    try {
      const outcome = await saveRenderedPng(
        rendered.dataUrl,
        buildReceiptFilename(receiptData.yearMonth),
        rendered.blob,
      );
      if (outcome === 'downloaded') {
        setStatusMessage('已保存高清小票长图。');
      } else if (outcome === 'shared') {
        setStatusMessage('已打开系统分享，可选择「存储图像」。');
      } else {
        setStatusMessage('请长按上方小票图片，选择「存储到照片」。');
      }
    } catch {
      setStatusMessage('请长按上方小票图片保存到相册。');
    } finally {
      setSaving(false);
    }
  };

  if (!visible) return null;

  return (
    <View style={styles.root}>
      <View style={[styles.header, webHeaderInset]}>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭月度小票" hitSlop={12} onPress={onClose} style={styles.headerCloseButton}>
          <Text style={styles.headerAction}>关闭</Text>
        </Pressable>
        <Text style={styles.headerTitle}>{appConfig.receipt.modalTitle}</Text>
        <View style={styles.headerSpacer} />
      </View>

        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          <View style={styles.monthBar}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="上一个月"
              disabled={!canPrevMonth}
              hitSlop={12}
              onPress={() => canPrevMonth && selectMonth(monthOptions[currentMonthIndex + 1].yearMonth)}
              style={styles.monthArrowButton}
            >
              <Text style={[styles.monthArrow, !canPrevMonth && styles.monthArrowDisabled]}>←</Text>
            </Pressable>
            <View style={styles.monthCenter}>
              <Text style={styles.monthLabel}>{receiptData.year}年 {receiptData.month}月</Text>
              <Text style={styles.monthSubLabel}>{receiptData.counts.total} {appConfig.unitName}记录</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="下一个月"
              disabled={!canNextMonth}
              hitSlop={12}
              onPress={() => canNextMonth && selectMonth(monthOptions[currentMonthIndex - 1].yearMonth)}
              style={styles.monthArrowButton}
            >
              <Text style={[styles.monthArrow, !canNextMonth && styles.monthArrowDisabled]}>→</Text>
            </Pressable>
          </View>

          {monthOptions.length > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {monthOptions.map((option) => {
                const active = option.yearMonth === receiptData.yearMonth;
                return (
                  <Pressable
                    key={option.yearMonth}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => selectMonth(option.yearMonth)}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {option.year}.{String(option.month).padStart(2, '0')}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          {receiptData.featuredCandidates.length > 0 ? (
            <View style={styles.featuredSection}>
              <Text style={styles.sectionLabel}>本月精选照片</Text>
              <View style={styles.chipScrollWrap}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.chipRow, styles.featuredChipRow]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: selectedFeaturedId === null }}
                    onPress={() => setSelectedFeaturedId(null)}
                    style={[styles.chip, selectedFeaturedId === null && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, selectedFeaturedId === null && styles.chipTextActive]}>不展示图片</Text>
                  </Pressable>
                  {receiptData.featuredCandidates.map((candidate) => {
                    const active = receiptData.featured?.mealId === candidate.mealId;
                    return (
                      <Pressable
                        key={candidate.mealId}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setSelectedFeaturedId(candidate.mealId)}
                        style={[styles.chip, active && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                          {candidate.dateShort} {candidate.mealType}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                <View pointerEvents="none" style={styles.chipFadeRight} />
              </View>
            </View>
          ) : null}

          <View style={styles.previewFrame}>
            {Platform.OS !== 'web' ? (
              <Text style={styles.previewPlaceholder}>小票长图导出目前仅在网页版本可用。</Text>
            ) : rendering && !rendered ? (
              <Text style={styles.previewPlaceholder}>正在排版小票…</Text>
            ) : rendered ? (
              createElement('img', {
                src: rendered.dataUrl,
                alt: `${receiptData.title}预览`,
                style: {
                  width: '100%',
                  maxWidth: 420,
                  height: 'auto',
                  display: 'block',
                  margin: '0 auto',
                  filter: 'drop-shadow(0 1px 2px rgba(24, 25, 22, 0.18)) drop-shadow(3px 8px 16px rgba(24, 25, 22, 0.14)) drop-shadow(8px 22px 42px rgba(24, 25, 22, 0.13))',
                  WebkitTouchCallout: 'default',
                  userSelect: 'none',
                },
              })
            ) : (
              <Text style={styles.previewPlaceholder}>暂时无法生成小票预览。</Text>
            )}
          </View>

          {Platform.OS === 'web' && rendered ? (
            <Text style={styles.saveHint}>
              {isIosSafari()
                ? '提示：点下方按钮导出，或直接长按上方小票图片保存到相册。'
                : '长按或右键上方图片也可直接保存。'}
            </Text>
          ) : null}
          {statusMessage ? <Text style={styles.statusText}>{statusMessage}</Text> : null}
        </ScrollView>

        <View style={[styles.footer, webFooterInset]}>
          <Pressable
            accessibilityRole="button"
            disabled={!rendered || rendering || saving || Platform.OS !== 'web'}
            onPress={() => void handleSave()}
            style={[styles.saveButton, (!rendered || rendering || saving || Platform.OS !== 'web') && styles.saveButtonDisabled]}
          >
            <Text style={styles.saveButtonText}>{saving ? '正在保存…' : appConfig.receipt.saveButton}</Text>
          </Pressable>
        </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFillObject, zIndex: 50, backgroundColor: PAPER },
  header: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    paddingTop: Platform.select({ ios: 56, default: 22 }),
    paddingBottom: 12,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#BDBEB7',
  },
  headerCloseButton: { minWidth: 52, minHeight: 40, justifyContent: 'center', alignItems: 'flex-start' },
  headerAction: { color: '#555650', fontSize: 15 },
  headerTitle: { color: INK, fontSize: 16, fontWeight: '500', letterSpacing: 0.3 },
  headerSpacer: { width: 52 },
  scroll: { flex: 1 },
  scrollContent: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 96,
  },
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
  },
  monthArrowButton: { paddingVertical: 6, paddingHorizontal: 8 },
  monthArrow: { color: INK, fontSize: 18 },
  monthArrowDisabled: { color: '#C1C2BC' },
  monthCenter: { alignItems: 'center' },
  monthLabel: { color: INK, fontSize: 18, fontWeight: '500', letterSpacing: 0.4 },
  monthSubLabel: { color: '#777872', fontSize: 12, marginTop: 3 },
  featuredSection: { marginTop: 12 },
  sectionLabel: { color: '#666762', fontSize: 12, marginBottom: 8, letterSpacing: 0.3 },
  chipScrollWrap: { position: 'relative' },
  chipRow: { flexDirection: 'row', gap: 8, paddingVertical: 4 },
  featuredChipRow: { paddingRight: 28 },
  chipFadeRight: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: 32,
    ...(Platform.OS === 'web'
      ? ({ backgroundImage: 'linear-gradient(to right, rgba(243, 242, 237, 0), rgba(243, 242, 237, 0.94) 76%, #F3F2ED)' } as object)
      : { backgroundColor: 'rgba(243, 242, 237, 0.65)' }),
  },
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#BDBEB7',
    borderRadius: 3,
    paddingVertical: 6,
    paddingHorizontal: 11,
    backgroundColor: 'transparent',
  },
  chipActive: {
    backgroundColor: INK,
    borderColor: INK,
  },
  chipText: { color: '#555650', fontSize: 12.5 },
  chipTextActive: { color: PAPER, fontWeight: '500' },
  previewFrame: {
    marginTop: 18,
    paddingTop: 24,
    paddingBottom: 34,
    paddingHorizontal: 22,
    backgroundColor: '#E2DED6',
    borderRadius: 6,
    minHeight: 220,
    justifyContent: 'center',
  },
  previewPlaceholder: { color: '#666762', fontSize: 13.5, textAlign: 'center', paddingVertical: 48 },
  saveHint: { color: '#777872', fontSize: 12, textAlign: 'center', marginTop: 12 },
  statusText: { color: INK, fontSize: 13, textAlign: 'center', marginTop: 8 },
  footer: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.select({ ios: 28, default: 18 }),
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: '#BDBEB7',
    backgroundColor: PAPER,
  },
  saveButton: {
    backgroundColor: INK,
    borderRadius: 4,
    paddingVertical: 14,
    alignItems: 'center',
  },
  saveButtonDisabled: { opacity: 0.45 },
  saveButtonText: { color: PAPER, fontSize: 15, fontWeight: '500', letterSpacing: 0.4 },
});
