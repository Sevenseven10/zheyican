import { createElement, useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { appConfig } from '../config/appConfig';
import type { Meal } from '../domain/meal';
import { isIosSafari, saveRenderedPng } from './canvasUtils';
import {
  buildPolaroidFilename,
  clampPolaroidPhotoIndex,
  computeMealSerialNumber,
  POLAROID_BACKDROP_OPTIONS,
} from './polaroidLogic';
import type { PolaroidBackdropMode } from './polaroidLogic';
import { renderPolaroidToImage } from './renderPolaroid';
import type { RenderedImageResult } from './renderMonthlyReceipt';

type Props = {
  meal: Meal | null;
  meals?: Meal[];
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

export function PolaroidModal({ meal, meals = [], onClose }: Props) {
  const [photoIndex, setPhotoIndex] = useState(0);
  const [filmTexture, setFilmTexture] = useState(false);
  const [backdrop, setBackdrop] = useState<PolaroidBackdropMode>('pure');
  const [rendered, setRendered] = useState<RenderedImageResult | null>(null);
  const [rendering, setRendering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  useEffect(() => {
    if (!meal) return;
    setPhotoIndex(0);
    setFilmTexture(false);
    setBackdrop('pure');
    setStatusMessage('');
  }, [meal?.id]);

  useEffect(() => {
    if (!meal || Platform.OS !== 'web') return;
    let cancelled = false;
    setRendering(true);
    setStatusMessage('');
    const safeIndex = clampPolaroidPhotoIndex(meal, photoIndex);
    const serialNumber = computeMealSerialNumber(meals, meal.id);
    void renderPolaroidToImage(meal, { photoIndex: safeIndex, filmTexture, backdrop, serialNumber })
      .then((result) => {
        if (!cancelled) setRendered(result);
      })
      .catch((error) => {
        if (!cancelled) {
          setRendered(null);
          setStatusMessage(error instanceof Error ? error.message : '相纸生成失败，请重试。');
        }
      })
      .finally(() => {
        if (!cancelled) setRendering(false);
      });
    return () => { cancelled = true; };
  }, [meal, photoIndex, filmTexture, backdrop]);

  const handleSave = async () => {
    if (!meal || !rendered || saving) return;
    setSaving(true);
    try {
      const outcome = await saveRenderedPng(
        rendered.dataUrl,
        buildPolaroidFilename(meal, photoIndex),
        rendered.blob,
      );
      if (outcome === 'downloaded') {
        setStatusMessage('已保存高清拍立得相纸。');
      } else if (outcome === 'shared') {
        setStatusMessage('已打开系统分享，可选择「存储图像」。');
      } else {
        setStatusMessage('请长按上方相纸图片，选择「存储到照片」。');
      }
    } catch {
      setStatusMessage('请长按上方相纸图片保存到相册。');
    } finally {
      setSaving(false);
    }
  };

  if (!meal) return null;

  return (
    <View style={styles.root}>
      <View style={[styles.header, webHeaderInset]}>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭制成相纸" hitSlop={12} onPress={onClose} style={styles.headerCloseButton}>
          <Text style={styles.headerAction}>关闭</Text>
        </Pressable>
        <Text style={styles.headerTitle}>{appConfig.polaroid.modalTitle}</Text>
        <View style={styles.headerSpacer} />
      </View>

        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          <View style={[styles.previewFrame, backdrop !== 'pure' && styles.previewFrameBackdrop]}>
            {Platform.OS !== 'web' ? (
              <Text style={styles.previewPlaceholder}>拍立得相纸导出目前仅在网页版本可用。</Text>
            ) : rendering && !rendered ? (
              <Text style={styles.previewPlaceholder}>正在冲洗相纸…</Text>
            ) : rendered ? (
              createElement('img', {
                src: rendered.dataUrl,
                alt: '单餐拍立得相纸预览',
                style: {
                  width: backdrop === 'pure' ? '100%' : 'auto',
                  maxWidth: backdrop === 'pure' ? 280 : 244,
                  maxHeight: backdrop === 'pure' ? 'none' : '44vh',
                  height: 'auto',
                  display: 'block',
                  margin: '0 auto',
                  borderRadius: 2,
                  boxShadow: backdrop === 'pure'
                    ? '0 1px 2px rgba(24, 25, 22, 0.18), 3px 8px 16px rgba(24, 25, 22, 0.14), 8px 22px 42px rgba(24, 25, 22, 0.13)'
                    : '0 2px 12px rgba(24, 25, 22, 0.12)',
                  WebkitTouchCallout: 'default',
                  userSelect: 'none',
                },
              })
            ) : (
              <Text style={styles.previewPlaceholder}>暂时无法生成相纸预览。</Text>
            )}
          </View>

          {meal && meal.photos.length > 1 ? (
            <View style={styles.optionBlock}>
              <Text style={styles.optionLabel}>选择主图</Text>
              <View style={styles.photoPickerRow}>
                {meal.photos.map((photo, index) => {
                  const active = index === photoIndex;
                  return (
                    <Pressable
                      key={`${photo.uri}-${index}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => setPhotoIndex(index)}
                      style={[styles.photoChip, active && styles.photoChipActive]}
                    >
                      <Text style={[styles.photoChipText, active && styles.photoChipTextActive]}>
                        照片 {index + 1}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          <View style={styles.toggleGroup}>
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: filmTexture }}
              onPress={() => setFilmTexture((prev) => !prev)}
              style={styles.toggleRow}
            >
              <Text style={styles.toggleLabel}>胶片质感</Text>
              <View style={[styles.switchTrack, filmTexture && styles.switchTrackOn]}>
                <View style={[styles.switchThumb, filmTexture && styles.switchThumbOn]} />
              </View>
            </Pressable>

            <View style={[styles.toggleRow, styles.toggleRowLast, styles.backdropRow]}>
              <View style={styles.segmentedControl} accessibilityRole="radiogroup">
                {POLAROID_BACKDROP_OPTIONS.map((option, index) => {
                  const active = backdrop === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active, checked: active }}
                      onPress={() => setBackdrop(option.id)}
                      style={[
                        styles.segmentOption,
                        index > 0 && styles.segmentOptionDivider,
                        active && styles.segmentOptionActive,
                      ]}
                    >
                      <Text style={[styles.segmentOptionText, active && styles.segmentOptionTextActive]}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>

          {Platform.OS === 'web' && rendered ? (
            <Text style={styles.saveHint}>
              {isIosSafari()
                ? '提示：点下方按钮导出，或直接长按上方相纸图片保存到相册。'
                : '长按或右键上方相纸也可直接保存。'}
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
            <Text style={styles.saveButtonText}>{saving ? '正在保存…' : appConfig.polaroid.saveButton}</Text>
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
  headerTitle: { color: INK, fontSize: 16, fontWeight: '400', letterSpacing: 0.3 },
  headerSpacer: { width: 52 },
  scroll: { flex: 1 },
  scrollContent: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 68,
  },
  previewFrame: {
    paddingVertical: 22,
    paddingHorizontal: 18,
    backgroundColor: '#E2DED6',
    borderRadius: 6,
    minHeight: 220,
    justifyContent: 'center',
  },
  previewFrameBackdrop: {
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  previewPlaceholder: { color: '#666762', fontSize: 13.5, textAlign: 'center', paddingVertical: 56 },
  optionBlock: { marginTop: 14 },
  optionLabel: { color: '#666762', fontSize: 12, marginBottom: 8, letterSpacing: 0.3 },
  photoPickerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  photoChip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#BDBEB7',
    borderRadius: 3,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  photoChipActive: { backgroundColor: INK, borderColor: INK },
  photoChipText: { color: '#555650', fontSize: 12.5 },
  photoChipTextActive: { color: PAPER, fontWeight: '500' },
  toggleGroup: {
    marginTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#BDBEB7',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#D6D6CE',
  },
  toggleRowLast: { borderBottomWidth: 0 },
  backdropRow: { paddingVertical: 12 },
  segmentedControl: {
    flex: 1,
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: '#BDBEB7',
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  segmentOption: {
    flex: 1,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    paddingHorizontal: 8,
    backgroundColor: 'transparent',
  },
  segmentOptionDivider: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderColor: '#BDBEB7',
  },
  segmentOptionActive: {
    backgroundColor: '#262422',
  },
  segmentOptionText: {
    color: '#555650',
    fontSize: 13,
    fontWeight: '400',
    letterSpacing: 0.2,
  },
  segmentOptionTextActive: {
    color: PAPER,
    fontWeight: '500',
  },
  toggleLabel: { color: INK, fontSize: 14.5 },
  switchTrack: {
    width: 40,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#E8E7E0',
    borderWidth: 1,
    borderColor: '#B5B6AE',
    padding: 2,
    justifyContent: 'center',
  },
  switchTrackOn: {
    backgroundColor: '#262422',
    borderColor: '#262422',
  },
  switchThumb: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FAF9F5',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#C5C6BE',
    alignSelf: 'flex-start',
  },
  switchThumbOn: {
    backgroundColor: '#FFFFFF',
    borderColor: 'transparent',
    alignSelf: 'flex-end',
  },
  saveHint: { color: '#777872', fontSize: 12, textAlign: 'center', marginTop: 14 },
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
