import { StatusBar } from 'expo-status-bar';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Alert, Animated, AppState, GestureResponderEvent, Image, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text,
  TextInput, useWindowDimensions, View,
} from 'react-native';
import { BRAND_SUBTITLE, BRAND_TITLE, initializeWithMinimum, SPLASH_FADE_MS } from './brandSplash';
import { appConfig } from './config/appConfig';
import { hasUnsavedMealChanges, isValidMealDate, isValidMealTime, MAX_MEAL_PHOTOS, mealTypeForHour, remainingPhotoSlots, resolveMealTypeOnTimeChange } from './domain/meal';
import type { Meal, MealFormSnapshot, MealType, PhotoComposition, PhotoDimensions } from './domain/meal';
import { applyHistoryDateSelection, applyHistorySearch, buildCalendarMonth, clearHistoryFilter, createInitialHistoryViewState, deriveHistory, INITIAL_HISTORY_BATCH, isSameMonth, monthFromYearAndIndex, monthKey, parseJumpYear, shiftMonth } from './historyQuery';
import type { HistoryViewState } from './historyQuery';
import { getMealPhotoLayout, getPhotoContainerWidth, platformLayout } from './platform/layout';
import { PhotoGestureSurface } from './platform/photoGestureSurface';
import { photoInputAvailability } from './platform/photoInput';
import { startPwaRuntime } from './platform/pwaRuntime';
import { setShellBackground } from './platform/shellBackground';
import { confirmDelete } from './platform/confirmDelete';
import { confirmDiscard } from './platform/confirmDiscard';
import { showNotice } from './platform/showNotice';
import { MealDateTimeFields } from './platform/mealDateTimeFields';
import type { PhotoInputAsset } from './platform/photoInput';
import { getComposedImageLayout, hasIntrinsicDimensions, normalizePhoto, normalizeRotation } from './photoLayout';
import { mealRepository, photoRepository } from './storage';
import { backupAvailable, backupSource, createBackupPart, planBackup, restoreValidatedParts, saveBackupPart, validateRestore } from './storage/backup';
import { formatLastExportLabel, readLastExportAt, writeLastExportAt } from './storage/lastExportRecord';
import { ensureFirstRecordAt, readFirstRecordAt, readReminderDismissedAt, shouldShowBackupReminder, writeReminderDismissedAt } from './storage/backupReminder';
import { MonthlyReceiptModal } from './export/MonthlyReceiptModal';
import { PolaroidModal } from './export/PolaroidModal';

type Screen = 'today' | 'add' | 'history' | 'data';

const PAPER = '#F3F2ED';
const INK = '#20211F';
const DARK = '#262725';
const MONO_FONT_FAMILY = Platform.select({
  ios: 'Menlo',
  web: 'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace',
  default: 'monospace',
});
const MONTH_EN = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const;
const WEEK_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;

const pad = (n: number) => String(n).padStart(2, '0');
const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeKey = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const defaultType = (d = new Date()): MealType => mealTypeForHour(d.getHours());
const weekLabel = (key: string) => ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][new Date(`${key}T12:00:00`).getDay()];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
function ComposedPhoto({ photo, frameWidth, frameHeight, onDimensionsResolved }: { photo: PhotoComposition; frameWidth: number; frameHeight: number; onDimensionsResolved?: (dimensions: PhotoDimensions) => void }) {
  const safePhoto = normalizePhoto(photo);
  const [resolvedUri, setResolvedUri] = useState<string | null>(() => photoRepository.resolvePhoto ? null : safePhoto.uri);
  const [resolvedDimensions, setResolvedDimensions] = useState<PhotoDimensions | null>(() => hasIntrinsicDimensions(safePhoto) ? { width: safePhoto.originalWidth, height: safePhoto.originalHeight } : null);
  useEffect(() => {
    let active = true;
    let retained = false;
    if (!photoRepository.resolvePhoto) { setResolvedUri(safePhoto.uri); return () => { active = false; }; }
    setResolvedUri(null);
    void photoRepository.resolvePhoto(safePhoto.uri).then((uri) => {
      if (!active) { if (uri) photoRepository.discardUnretainedPhoto?.(safePhoto.uri); return; }
      if (uri) { photoRepository.retainPhoto?.(safePhoto.uri); retained = true; }
      setResolvedUri(uri);
    });
    return () => { active = false; if (retained) photoRepository.releasePhoto?.(safePhoto.uri); };
  }, [safePhoto.uri]);
  useEffect(() => {
    if (hasIntrinsicDimensions(safePhoto)) {
      setResolvedDimensions({ width: safePhoto.originalWidth, height: safePhoto.originalHeight });
      return;
    }
    setResolvedDimensions(null);
  }, [safePhoto.originalHeight, safePhoto.originalWidth, safePhoto.uri]);
  if (!resolvedUri) return <View style={styles.photoFallback} />;
  if (!resolvedDimensions) {
    return <Image
      source={{ uri: resolvedUri }}
      resizeMode="cover"
      style={StyleSheet.absoluteFill}
      onLoad={(event) => {
        const next = event.nativeEvent.source;
        if (!hasIntrinsicDimensions(next)) return;
        const dimensions = { width: next.width, height: next.height };
        setResolvedDimensions(dimensions);
        onDimensionsResolved?.(dimensions);
      }}
    />;
  }
  const resolvedPhoto = { ...safePhoto, originalWidth: resolvedDimensions.width, originalHeight: resolvedDimensions.height };
  const layout = getComposedImageLayout(resolvedPhoto, frameWidth, frameHeight);
  const rotation = normalizeRotation(safePhoto.rotation);
  if (rotation === 0) {
    return <Image
      source={{ uri: resolvedUri }}
      resizeMode="cover"
      style={{ position: 'absolute', ...layout }}
    />;
  }
  const swapped = rotation === 1 || rotation === 3;
  return (
    <View style={{ position: 'absolute', left: layout.left, top: layout.top, width: layout.width, height: layout.height, overflow: 'hidden' }}>
      <Image
        source={{ uri: resolvedUri }}
        resizeMode="cover"
        style={{
          position: 'absolute',
          left: swapped ? (layout.width - layout.height) / 2 : 0,
          top: swapped ? (layout.height - layout.width) / 2 : 0,
          width: swapped ? layout.height : layout.width,
          height: swapped ? layout.width : layout.height,
          transform: [{ rotate: `${rotation * 90}deg` }],
        }}
      />
    </View>
  );
}

function MealPhotoGrid({ photos, onPhotoPress, onDimensionsResolved, renderOverlay, compactHeight }: { photos: PhotoComposition[]; onPhotoPress?: (index: number) => void; onDimensionsResolved?: (index: number, dimensions: PhotoDimensions) => void; renderOverlay?: (index: number) => ReactNode; compactHeight?: number }) {
  const count = photos.length;
  const { width: windowWidth } = useWindowDimensions();
  const containerWidth = getPhotoContainerWidth(windowWidth);
  if (!count) return null;
  const sourceLayout = getMealPhotoLayout(count, containerWidth);
  const scale = compactHeight ? Math.min(1, compactHeight / sourceLayout.height) : 1;
  const layout = scale === 1 ? sourceLayout : { height: sourceLayout.height * scale, frames: sourceLayout.frames.map((frame) => ({ ...frame, top: frame.top * scale, left: frame.left * scale, width: frame.width * scale, height: frame.height * scale })) };
  return <View style={[styles.photoGrid, { height: layout.height }]}>
    {photos.map((photo, index) => {
      const frame = layout.frames[index];
      return <View key={photo.uri} style={[styles.mealPhotoFrame, frame]}>
        <ComposedPhoto photo={photo} frameWidth={frame.width} frameHeight={frame.height} onDimensionsResolved={onDimensionsResolved ? (dimensions) => onDimensionsResolved(index, dimensions) : undefined} />
        {onPhotoPress ? <Pressable accessibilityRole="button" onPress={() => onPhotoPress(index)} style={StyleSheet.absoluteFill} /> : null}
        {renderOverlay?.(index)}
      </View>;
    })}
  </View>;
}

function Nav({ screen, go }: { screen: Screen; go: (s: Screen) => void }) {
  return <View nativeID="app-bottom-nav" style={[styles.nav, platformLayout.nav]}>
    <Pressable accessibilityRole="button" accessibilityState={{ selected: screen === 'today' }} hitSlop={12} onPress={() => go('today')} style={styles.navTab}><Text style={[styles.navText, screen === 'today' && styles.activeNav]}>{appConfig.copy.nav.today}</Text><View style={[styles.navDot, screen === 'today' && styles.navDotActive]} /></Pressable>
    <Pressable accessibilityRole="button" hitSlop={16} onPress={() => go('add')}><Text style={styles.plus}>＋</Text></Pressable>
    <Pressable accessibilityRole="button" accessibilityState={{ selected: screen === 'history' }} hitSlop={12} onPress={() => go('history')} style={styles.navTab}><Text style={[styles.navText, screen === 'history' && styles.activeNav]}>{appConfig.copy.nav.history}</Text><View style={[styles.navDot, screen === 'history' && styles.navDotActive]} /></Pressable>
  </View>;
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('today');
  const [meals, setMeals] = useState<Meal[]>([]);
  const [editingMeal, setEditingMeal] = useState<Meal | null>(null);
  const [returnScreen, setReturnScreen] = useState<'today' | 'history'>('today');
  const [historyView, setHistoryView] = useState<HistoryViewState>(() => createInitialHistoryViewState());
  const historyScrollYRef = useRef(0);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [polaroidMeal, setPolaroidMeal] = useState<Meal | null>(null);
  const [firstRecordAt, setFirstRecordAt] = useState<string | null>(() => readFirstRecordAt());
  const [lastExportAt, setLastExportAt] = useState<string | null>(() => readLastExportAt());
  const [reminderDismissedAt, setReminderDismissedAt] = useState<string | null>(() => readReminderDismissedAt());
  const [startup, setStartup] = useState<'loading' | 'fading' | 'ready' | 'error'>('loading');
  const [startupError, setStartupError] = useState<string | null>(null);
  const [orphanCandidates, setOrphanCandidates] = useState<string[] | null>(null);
  const splashOpacity = useRef(new Animated.Value(1)).current;
  const syncFirstRecordAt = (nextMeals: Meal[]) => {
    const resolved = ensureFirstRecordAt(nextMeals);
    if (resolved) setFirstRecordAt((current) => current ?? resolved);
  };
  const refresh = async () => {
    const nextMeals = await mealRepository.listMeals();
    setMeals(nextMeals);
    syncFirstRecordAt(nextMeals);
  };
  const start = async () => {
    setStartup('loading');
    setStartupError(null);
    splashOpacity.setValue(1);
    const result = await initializeWithMinimum(mealRepository.initialize, mealRepository.listMeals);
    if (!result.ok) { setStartupError('无法打开本地记录，请重试。'); setStartup('error'); return; }
    setMeals(result.data);
    syncFirstRecordAt(result.data);
    // Start the snapshot before the first interactive screen, but never wait for it.
    void photoRepository.getStartupOrphanCandidatePhotoIds?.().then(setOrphanCandidates).catch(() => {});
    setStartup('fading');
    Animated.timing(splashOpacity, { toValue: 0, duration: SPLASH_FADE_MS, useNativeDriver: true }).start(() => { setStartup('ready'); });
  };
  useEffect(() => { void start(); void startPwaRuntime(); }, []);
  useEffect(() => {
    if (startup !== 'ready' || !orphanCandidates?.length || !photoRepository.cleanupOrphans) return;
    const task = () => { void photoRepository.cleanupOrphans!(orphanCandidates).catch(() => {}); };
    const idle = globalThis as typeof globalThis & { requestIdleCallback?: (callback: () => void) => number; cancelIdleCallback?: (id: number) => void };
    const id = idle.requestIdleCallback ? idle.requestIdleCallback(task) : setTimeout(task, 400);
    return () => { if (idle.cancelIdleCallback && typeof id === 'number') idle.cancelIdleCallback(id); else clearTimeout(id as ReturnType<typeof setTimeout>); };
  }, [orphanCandidates, startup]);
  useLayoutEffect(() => { setShellBackground(startup === 'ready' && screen === 'add' ? 'dark' : 'light'); }, [screen, startup]);
  const todayKey = dateKey();
  const currentMonthPrefix = `${todayKey.slice(0, 7)}-`;
  const today = meals.filter((meal) => meal.mealDate === todayKey).sort((a, b) => a.mealTime.localeCompare(b.mealTime));
  const monthMealCount = meals.filter((meal) => meal.mealDate.startsWith(currentMonthPrefix)).length;
  const go = (next: Screen) => { if (next === 'add') { setEditingMeal(null); setReturnScreen('today'); } setScreen(next); };
  const edit = (meal: Meal, from: 'today' | 'history') => { setEditingMeal(meal); setReturnScreen(from); setScreen('add'); };
  const showBackupReminder = useMemo(
    () => shouldShowBackupReminder({ meals, firstRecordAt, lastExportAt, dismissedAt: reminderDismissedAt }),
    [meals, firstRecordAt, lastExportAt, reminderDismissedAt],
  );
  const dismissBackupReminder = () => {
    const dismissedAt = writeReminderDismissedAt(new Date().toISOString());
    if (dismissedAt) setReminderDismissedAt(dismissedAt);
  };
  if (startup === 'loading' || startup === 'fading') return <Animated.View style={[styles.brandSplash, platformLayout.brandSplash, { opacity: splashOpacity }]}><StatusBar style="dark" /><View style={styles.brandMark}><Text style={styles.brandTitle}>{BRAND_TITLE}</Text><View style={styles.brandRule} /><Text style={styles.brandSubtitle}>{BRAND_SUBTITLE}</Text></View><Text style={[styles.brandIndex, platformLayout.brandIndex]}>{appConfig.splashIndex}</Text></Animated.View>;
  if (startup === 'error') return <View style={[styles.startupError, platformLayout.startupError]}><StatusBar style="dark" /><Text style={styles.startupErrorTitle}>记录暂时没有打开</Text><Text style={styles.startupErrorCopy}>{startupError}</Text><Pressable accessibilityRole="button" onPress={() => void start()} style={styles.startupRetry}><Text style={styles.startupRetryText}>重试</Text></Pressable></View>;
  if (screen === 'add') return <AddMeal meal={editingMeal} onCancel={() => setScreen(returnScreen)} onSave={async () => { await refresh(); setEditingMeal(null); setScreen(returnScreen); }} onDelete={async () => { await refresh(); setEditingMeal(null); setScreen(returnScreen); }} />;
  if (screen === 'data') return <DataBackup meals={meals} onBack={() => setScreen('history')} onRestoreComplete={refresh} onBackupComplete={setLastExportAt} />;
  return <View style={styles.app}><StatusBar style="dark" />
    {screen === 'today' ? <Today meals={today} monthMealCount={monthMealCount} onAdd={() => go('add')} onEdit={(meal) => edit(meal, 'today')} onPolaroid={setPolaroidMeal} /> : <History meals={meals} viewState={historyView} onViewStateChange={setHistoryView} initialScrollY={historyScrollYRef.current} onScrollYChange={(y) => { historyScrollYRef.current = y; }} onEdit={(meal) => edit(meal, 'history')} onDataBackup={() => setScreen('data')} onOpenReceipt={() => setReceiptOpen(true)} onPolaroid={setPolaroidMeal} showBackupReminder={showBackupReminder} onDismissBackupReminder={dismissBackupReminder} />}
    <Nav screen={screen} go={go} />
    <MonthlyReceiptModal visible={receiptOpen} meals={meals} onClose={() => setReceiptOpen(false)} />
    <PolaroidModal meal={polaroidMeal} meals={meals} onClose={() => setPolaroidMeal(null)} />
  </View>;
}

function Today({ meals, monthMealCount, onAdd, onEdit, onPolaroid }: { meals: Meal[]; monthMealCount: number; onAdd: () => void; onEdit: (meal: Meal) => void; onPolaroid: (meal: Meal) => void }) {
  const now = new Date();
  const todayKey = dateKey(now);
  const isEmpty = meals.length === 0;
  return <ScrollView style={styles.screenScroll} contentContainerStyle={[styles.page, platformLayout.page]} showsVerticalScrollIndicator={false}>
    <View style={styles.topline}><Text style={styles.wordmark}>{appConfig.appName}</Text><View style={styles.monthBadgeRow}><Text style={styles.monthBadgeText}>本月</Text><Text style={styles.monthBadgeCount}>{monthMealCount}</Text><Text style={styles.monthBadgeText}>{appConfig.unitName}</Text></View></View>
    <View style={[styles.dateBlock, isEmpty && styles.dateBlockEmpty]}><Text style={styles.bigDay}>{pad(now.getDate())}</Text><View style={styles.dateMetaStack}><Text style={styles.dateYearMonth}>{`${now.getFullYear()}.${pad(now.getMonth() + 1)}`}</Text><Text style={styles.dateWeekday}>{`${WEEK_EN[now.getDay()]} · ${weekLabel(todayKey)}`}</Text></View></View>
    <View style={styles.rule} />
    {isEmpty ? <View style={styles.emptyToday}><Text style={styles.emptyTodayCopy}>{appConfig.copy.today.emptyCopy}</Text><Pressable accessibilityRole="button" onPress={onAdd} style={({ pressed }) => [styles.emptyTodayAction, pressed && styles.emptyTodayActionPressed]}>{({ pressed }) => <Text style={[styles.emptyTodayActionText, pressed && styles.emptyTodayActionTextPressed]}>{appConfig.copy.today.emptyAction}</Text>}</Pressable></View> : meals.map((meal) => <MealItem key={meal.id} meal={meal} onPress={() => onEdit(meal)} onPolaroid={onPolaroid} />)}
  </ScrollView>;
}

function MealItem({ meal, onPress, onPolaroid }: { meal: Meal; onPress: () => void; onPolaroid: (meal: Meal) => void }) {
  return <View style={styles.mealItem}><Pressable accessibilityRole="button" onPress={onPress}><Text style={styles.mealMeta}>{meal.mealType} · {meal.mealTime}</Text><MealPhotoGrid photos={meal.photos} /></Pressable><View style={styles.todayContentRow}><Pressable accessibilityRole="button" onPress={onPress} style={styles.todayContentMain}><Text style={styles.foodText}>{meal.foodText}</Text>{meal.note ? <Text style={styles.note}>{meal.note}</Text> : null}</Pressable><Pressable accessibilityRole="button" accessibilityLabel={appConfig.copy.history.polaroidEntry} hitSlop={10} onPress={() => onPolaroid(meal)} style={styles.todayPolaroidButton}><Text numberOfLines={1} style={styles.polaroidActionText}>{appConfig.copy.history.polaroidEntry}</Text></Pressable></View><View style={styles.rule} /></View>;
}

function History({ meals, viewState, onViewStateChange, initialScrollY, onScrollYChange, onEdit, onDataBackup, onOpenReceipt, onPolaroid, showBackupReminder, onDismissBackupReminder }: { meals: Meal[]; viewState: HistoryViewState; onViewStateChange: (updater: HistoryViewState | ((current: HistoryViewState) => HistoryViewState)) => void; initialScrollY: number; onScrollYChange: (y: number) => void; onEdit: (meal: Meal) => void; onDataBackup: () => void; onOpenReceipt: () => void; onPolaroid: (meal: Meal) => void; showBackupReminder: boolean; onDismissBackupReminder: () => void }) {
  const { searchQuery, selectedDate, calendarOpen, calendarMonth, visibleCount } = viewState;
  const [monthJumpOpen, setMonthJumpOpen] = useState(false);
  const [jumpYear, setJumpYear] = useState(() => String(calendarMonth.getFullYear()));
  const scrollRef = useRef<ScrollView>(null);
  const pendingScrollRestoreRef = useRef<number | null>(initialScrollY > 0 ? initialScrollY : null);
  const restoreScrollIfPending = () => {
    const targetY = pendingScrollRestoreRef.current;
    if (targetY === null || !scrollRef.current) return;
    scrollRef.current.scrollTo({ y: targetY, animated: false });
  };
  useLayoutEffect(() => {
    if (pendingScrollRestoreRef.current === null) return;
    restoreScrollIfPending();
    let cancelled = false;
    const finish = () => {
      if (cancelled) return;
      restoreScrollIfPending();
      pendingScrollRestoreRef.current = null;
    };
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(finish) : null;
    const timer = raf === null ? setTimeout(finish, 0) : null;
    return () => {
      cancelled = true;
      if (raf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      if (timer !== null) clearTimeout(timer);
    };
  }, []);
  const resetScrollPosition = () => {
    pendingScrollRestoreRef.current = null;
    onScrollYChange(0);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  const captureScrollPosition = () => {
    const node = scrollRef.current?.getScrollableNode?.() as { scrollTop?: unknown } | null | undefined;
    if (typeof node?.scrollTop === 'number' && Number.isFinite(node.scrollTop)) onScrollYChange(Math.max(0, node.scrollTop));
  };
  const history = useMemo(() => deriveHistory(meals, searchQuery, selectedDate), [meals, searchQuery, selectedDate]);
  const calendarDays = useMemo(() => buildCalendarMonth(calendarMonth, history.datesWithMeals), [calendarMonth, history.datesWithMeals]);
  const visibleMeals = useMemo(() => history.displayMeals.slice(0, visibleCount), [history.displayMeals, visibleCount]);
  const groups = useMemo(() => Array.from(new Set(visibleMeals.map((meal) => meal.mealDate))).map((date) => ({ date, meals: visibleMeals.filter((meal) => meal.mealDate === date).sort((a, b) => a.mealTime.localeCompare(b.mealTime)) })), [visibleMeals]);
  const updateSearch = (value: string) => { onViewStateChange((current) => applyHistorySearch(current, value)); resetScrollPosition(); };
  const chooseDate = (date: string) => { onViewStateChange((current) => applyHistoryDateSelection(current, date)); resetScrollPosition(); };
  const clearFilter = () => { onViewStateChange((current) => clearHistoryFilter(current)); resetScrollPosition(); };
  const moveCalendar = (delta: number) => {
    if (selectedDate !== null) resetScrollPosition();
    onViewStateChange((current) => ({ ...current, calendarMonth: shiftMonth(current.calendarMonth, delta), selectedDate: null, visibleCount: current.selectedDate !== null ? INITIAL_HISTORY_BATCH : current.visibleCount }));
  };
  const openMonthJump = () => { setJumpYear(String(calendarMonth.getFullYear())); setMonthJumpOpen(true); };
  const jumpToMonth = (monthIndex: number) => {
    const year = parseJumpYear(jumpYear); if (year === null) return; const target = monthFromYearAndIndex(year, monthIndex); if (!target) return;
    if (selectedDate !== null) resetScrollPosition();
    onViewStateChange((current) => ({ ...current, calendarMonth: target, selectedDate: null, visibleCount: current.selectedDate !== null ? INITIAL_HISTORY_BATCH : current.visibleCount }));
    setMonthJumpOpen(false);
  };
  const returnToToday = () => {
    if (selectedDate !== null) resetScrollPosition();
    onViewStateChange((current) => ({ ...current, calendarMonth: new Date(), selectedDate: null, visibleCount: current.selectedDate !== null ? INITIAL_HISTORY_BATCH : current.visibleCount }));
    setMonthJumpOpen(false);
  };
  return <ScrollView style={styles.screenScroll} ref={scrollRef} contentContainerStyle={[styles.page, platformLayout.page]} showsVerticalScrollIndicator={false} scrollEventThrottle={16} onContentSizeChange={restoreScrollIfPending} onScrollBeginDrag={() => { pendingScrollRestoreRef.current = null; }} onScroll={(event) => { if (pendingScrollRestoreRef.current !== null) return; onScrollYChange(Math.max(0, event.nativeEvent.contentOffset.y)); }}>
    <View style={styles.topline}><Text style={styles.wordmark}>{appConfig.appName}</Text><View style={styles.historyTopActions}><Pressable accessibilityRole="button" accessibilityLabel={appConfig.copy.history.receiptEntry} hitSlop={12} onPress={onOpenReceipt}><Text style={styles.historyTopActionPrimary}>{appConfig.copy.history.receiptEntry}</Text></Pressable><Text style={styles.historyTopSeparator}>·</Text><Pressable accessibilityRole="button" accessibilityLabel={appConfig.copy.history.backupEntry} hitSlop={12} onPress={() => { captureScrollPosition(); onDataBackup(); }}><Text style={styles.historyTopAction}>{appConfig.copy.history.backupEntry}</Text></Pressable></View></View><Text style={styles.historyTitle}>{appConfig.copy.history.title}</Text>
    <View style={styles.historyTools}><View style={styles.searchField}><View pointerEvents="none" style={styles.searchIcon}><View style={styles.searchIconRing} /><View style={styles.searchIconHandle} /></View><TextInput accessibilityLabel={appConfig.copy.history.searchLabel} value={searchQuery} onChangeText={updateSearch} placeholder={appConfig.copy.history.searchPlaceholder} placeholderTextColor="#858680" style={styles.searchInput} returnKeyType="search" /></View><View style={styles.historyToolActions}>{searchQuery.length > 0 ? <Pressable hitSlop={10} onPress={() => updateSearch('')}><Text style={styles.historyToolText}>清空</Text></Pressable> : null}<Pressable hitSlop={10} onPress={() => onViewStateChange((current) => ({ ...current, calendarOpen: !current.calendarOpen }))}><Text style={styles.historyDateActionText}>{calendarOpen ? '收起月历' : '按日期找'}</Text></Pressable></View></View>
    {calendarOpen ? <View style={styles.calendar}><View style={styles.calendarHeader}><Pressable hitSlop={12} onPress={() => moveCalendar(-1)}><Text style={styles.calendarArrow}>←</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel="选择年月" hitSlop={10} onPress={openMonthJump} style={styles.calendarTitleButton}><Text style={styles.calendarTitle}>{calendarMonth.getFullYear()}年 {calendarMonth.getMonth() + 1}月⌄</Text></Pressable><Pressable hitSlop={12} onPress={() => moveCalendar(1)}><Text style={styles.calendarArrow}>→</Text></Pressable></View>{!isSameMonth(calendarMonth, new Date()) ? <Pressable onPress={returnToToday} style={styles.todayShortcut}><Text style={styles.historyToolText}>回到今天</Text></Pressable> : null}{monthJumpOpen ? <View style={styles.monthJumpPanel}><View style={styles.monthJumpTop}><TextInput accessibilityLabel="输入四位年份" value={jumpYear} onChangeText={setJumpYear} keyboardType="number-pad" maxLength={6} placeholder="年份" placeholderTextColor="#858680" style={styles.yearInput} /><Pressable hitSlop={10} onPress={() => setMonthJumpOpen(false)}><Text style={styles.historyToolText}>取消</Text></Pressable></View>{parseJumpYear(jumpYear) === null ? <Text style={styles.yearError}>请输入 1900–2100 的四位年份</Text> : null}<View style={styles.monthGrid}>{Array.from({ length: 12 }, (_, index) => <Pressable accessibilityRole="button" accessibilityLabel={`${index + 1}月`} disabled={parseJumpYear(jumpYear) === null} key={index} onPress={() => jumpToMonth(index)} style={styles.monthChoice}><Text style={[styles.monthChoiceText, parseJumpYear(jumpYear) === null && styles.monthChoiceDisabled]}>{index + 1}月</Text></Pressable>)}</View></View> : null}<View style={styles.calendarWeek}>{['日', '一', '二', '三', '四', '五', '六'].map((day) => <Text key={day} style={styles.calendarWeekday}>{day}</Text>)}</View><View style={styles.calendarGrid}>{calendarDays.map((day) => <Pressable accessibilityRole="button" accessibilityLabel={day.date} key={day.date} onPress={() => chooseDate(day.date)} style={[styles.calendarDay, selectedDate === day.date && styles.calendarDaySelected]}><Text style={[styles.calendarDayText, !day.inMonth && styles.calendarDayOutside, selectedDate === day.date && styles.calendarDayTextSelected]}>{day.day}</Text>{day.hasMeals ? <View style={styles.calendarDot} /> : null}</Pressable>)}</View></View> : null}
    <View style={[styles.rule, platformLayout.historyDivider]} />
    {showBackupReminder ? <View style={styles.backupReminderBar}><Text numberOfLines={1} style={styles.backupReminderText}>{appConfig.copy.history.backupReminderText}</Text><View style={styles.backupReminderActions}><Pressable accessibilityRole="button" hitSlop={10} onPress={() => { captureScrollPosition(); onDataBackup(); }} style={styles.backupReminderAction}><Text style={styles.backupReminderActionText}>{appConfig.copy.history.backupReminderAction}</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel={appConfig.copy.history.backupReminderDismissLabel} hitSlop={10} onPress={onDismissBackupReminder}><Text style={styles.backupReminderDismiss}>×</Text></Pressable></View></View> : null}
    {history.mode === 'date' ? <View style={styles.historyContext}><Text style={styles.historyContextText}>{selectedDate?.slice(5).replace('-', '.')} 的记录</Text><Pressable hitSlop={10} onPress={clearFilter}><Text style={styles.historyToolText}>返回全部</Text></Pressable></View> : history.mode === 'search' ? <Text style={styles.historyContextText}>找到 {history.searchResults.length} {appConfig.unitName}</Text> : null}
    {!groups.length ? <View style={styles.empty}><Text style={styles.emptyTitle}>{history.mode === 'timeline' ? appConfig.copy.history.emptyTimelineTitle : appConfig.copy.history.emptySearchTitle}</Text>{history.mode === 'timeline' ? <Text style={styles.emptyCopy}>{appConfig.copy.history.emptyTimelineCopy}</Text> : <Pressable onPress={clearFilter} style={styles.emptyAction}><Text style={styles.emptyActionText}>{appConfig.copy.history.emptySearchAction}</Text></Pressable>}</View> : groups.map(({ date, meals: daily }) => <View key={date} style={styles.dayGroup}><View style={styles.dayHeading}><Text style={styles.dayNumber}>{date.slice(5).replace('-', '.')}</Text><Text style={styles.caption}>{weekLabel(date)}</Text></View>{daily.map((meal) => <View key={meal.id} style={styles.historyMeal}><Pressable accessibilityRole="button" onPress={() => { captureScrollPosition(); onEdit(meal); }}><MealPhotoGrid photos={meal.photos} /></Pressable><View style={styles.historyCaptionRow}><Pressable accessibilityRole="button" onPress={() => { captureScrollPosition(); onEdit(meal); }} style={styles.historyCaptionMain}><Text style={styles.historyCaption}>{meal.mealType} · {meal.mealTime}　{meal.foodText}</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel={appConfig.copy.history.polaroidEntry} hitSlop={10} onPress={() => onPolaroid(meal)} style={styles.historyPolaroidButton}><Text style={styles.polaroidActionText}>{appConfig.copy.history.polaroidEntry}</Text></Pressable></View></View>)}<View style={styles.rule} /></View>)}
    {history.displayMeals.length > visibleCount ? <Pressable accessibilityRole="button" onPress={() => onViewStateChange((current) => ({ ...current, visibleCount: current.visibleCount + INITIAL_HISTORY_BATCH }))} style={styles.loadMore}><Text style={styles.loadMoreText}>加载更多</Text></Pressable> : null}
    <Pressable accessibilityRole="button" onPress={() => { captureScrollPosition(); onDataBackup(); }} style={[styles.dataBackupEntry, platformLayout.dataBackupEntry]}><Text style={styles.dataBackupEntryText}>{appConfig.copy.history.backupEntry}</Text><Text style={styles.dataBackupEntryHint}>{appConfig.copy.history.backupEntryHint}</Text></Pressable>
  </ScrollView>;
}

type BackupDetail = 'backup' | 'restore' | null;
function DataBackup({ meals, onBack, onRestoreComplete, onBackupComplete }: { meals: Meal[]; onBack: () => void; onRestoreComplete: () => Promise<void>; onBackupComplete?: (exportedAt: string) => void }) {
  const [detail, setDetail] = useState<BackupDetail>(null);
  const [backupPlan, setBackupPlan] = useState<Awaited<ReturnType<typeof planBackup>> | null>(null);
  const [partIndex, setPartIndex] = useState(0);
  const [readyPart, setReadyPart] = useState<Awaited<ReturnType<typeof createBackupPart>> | null>(null);
  const [lastExportAt, setLastExportAt] = useState<string | null>(() => readLastExportAt());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const photoCount = useMemo(() => meals.reduce((total, meal) => total + meal.photos.length, 0), [meals]);
  const resetBackupPlan = () => { setBackupPlan(null); setPartIndex(0); setReadyPart(null); };
  const closeDetail = () => { if (busy) return; resetBackupPlan(); setMessage(''); setDetail(null); };
  const openDetail = (next: Exclude<BackupDetail, null>) => { resetBackupPlan(); setMessage(''); setDetail(next); };
  const prepareBackup = async () => {
    if (!backupAvailable || !backupSource || busy) return;
    setBusy(true); setMessage('正在计算备份分卷…');
    try { setBackupPlan(await planBackup(backupSource)); setPartIndex(0); setReadyPart(null); setMessage(''); } catch (error) { setMessage(error instanceof Error ? error.message : '备份暂时无法准备。'); } finally { setBusy(false); }
  };
  const preparePart = async (index = partIndex) => {
    if (!backupPlan || !backupSource || busy) return;
    setBusy(true); setMessage(`正在生成第 ${index + 1} / ${backupPlan.parts.length} 卷…`);
    try { setReadyPart(await createBackupPart(backupSource, backupPlan, index)); setMessage(''); } catch (error) { setMessage(error instanceof Error ? error.message : '这一卷暂时无法生成。'); } finally { setBusy(false); }
  };
  const savePart = async () => {
    if (!backupPlan || !readyPart || busy) return;
    setBusy(true);
    try {
      await saveBackupPart(readyPart.file);
      setReadyPart(null);
      if (partIndex + 1 < backupPlan.parts.length) { const next = partIndex + 1; setPartIndex(next); setMessage('上一卷已释放，请生成下一卷。'); }
      else {
        const exportedAt = writeLastExportAt(new Date().toISOString());
        if (exportedAt) {
          setLastExportAt(exportedAt);
          onBackupComplete?.(exportedAt);
        }
        resetBackupPlan();
        setMessage('导出完成。');
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : '这一卷暂时无法保存。'); } finally { setBusy(false); }
  };
  const selectRestore = () => {
    if (!backupAvailable || busy) return;
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.zip,application/zip'; input.multiple = true;
    input.onchange = () => { const files = Array.from(input.files ?? []); if (files.length) void restore(files); }; input.click();
  };
  const restore = async (files: File[]) => {
    if (!backupSource) return;
    setBusy(true); setMessage('正在验证全部备份分卷…');
    let result: Awaited<ReturnType<typeof restoreValidatedParts>> | null = null;
    let persistenceError: unknown = null;
    let refreshFailed = false;
    try {
      try {
        const valid = await validateRestore(files);
        setMessage('正在恢复…');
        result = await restoreValidatedParts(backupSource, valid);
      } catch (error) { persistenceError = error; }
      if (persistenceError === null) {
        try { await onRestoreComplete(); } catch { refreshFailed = true; }
        if (!refreshFailed) setMessage(`恢复完成：新增 ${result.added} 餐，跳过 ${result.skipped} 餐，冲突 ${result.conflicts} 餐。`);
        else setMessage('恢复已经完成，但当前列表刷新失败，请重新打开后查看。');
      } else {
        setMessage(persistenceError instanceof Error ? persistenceError.message : '恢复暂时无法完成。');
      }
    } finally { setBusy(false); }
  };
  if (detail) {
    const isBackup = detail === 'backup';
    return <ScrollView style={styles.screenScroll} contentContainerStyle={[styles.dataPage, platformLayout.dataPage]} showsVerticalScrollIndicator={false}>
      <View style={styles.dataHeader}><Pressable accessibilityRole="button" accessibilityLabel={`返回${appConfig.copy.backup.title}`} disabled={busy} hitSlop={12} onPress={closeDetail}><Text style={styles.dataBack}>返回</Text></Pressable><Text style={styles.wordmark}>{appConfig.appName}</Text></View>
      <Text style={styles.dataTitle}>{isBackup ? appConfig.copy.backup.exportTitle : appConfig.copy.backup.restoreTitle}</Text>
      <View style={styles.rule} />
      {isBackup ? <><Text style={styles.dataLead}>{appConfig.copy.backup.exportLead}</Text><Text style={styles.dataCopy}>数据保存在本机，建议定期备份。</Text>{backupAvailable ? (backupPlan ? <View style={styles.preparing}><Text style={styles.preparingText}>备份共 {backupPlan.parts.length} 卷</Text>{readyPart ? <Pressable disabled={busy} onPress={() => void savePart()} style={styles.backupAction}><Text style={styles.backupActionTitle}>保存第 {partIndex + 1} / {backupPlan.parts.length} 卷</Text></Pressable> : <Pressable disabled={busy} onPress={() => void preparePart()} style={styles.backupAction}><Text style={styles.backupActionTitle}>{busy ? '正在生成…' : `生成第 ${partIndex + 1} / ${backupPlan.parts.length} 卷`}</Text></Pressable>}</View> : <Pressable disabled={busy} onPress={() => void prepareBackup()} style={styles.backupAction}><Text style={styles.backupActionTitle}>{busy ? '正在准备…' : '准备备份'}</Text></Pressable>) : <View style={styles.preparing}><Text style={styles.preparingText}>备份目前仅在网页版本可用</Text></View>}</> : <><Text style={styles.dataLead}>{appConfig.copy.backup.restoreLead}</Text><Text style={styles.dataCopy}>现有记录不会被覆盖。</Text>{backupAvailable ? <Pressable disabled={busy} onPress={selectRestore} style={styles.backupAction}><Text style={styles.backupActionTitle}>{busy ? '正在恢复…' : '选择备份分卷'}</Text></Pressable> : <View style={styles.preparing}><Text style={styles.preparingText}>恢复目前仅在网页版本可用</Text></View>}</>}
      {message ? <View style={styles.preparing}><Text style={styles.preparingText}>{message}</Text></View> : null}
    </ScrollView>;
  }
  return <ScrollView style={styles.screenScroll} contentContainerStyle={[styles.dataPage, platformLayout.dataPage]} showsVerticalScrollIndicator={false}>
    <View style={styles.dataHeader}><Pressable accessibilityRole="button" accessibilityLabel="返回历史" hitSlop={12} onPress={onBack}><Text style={styles.dataBack}>返回</Text></Pressable><Text style={styles.wordmark}>{appConfig.appName}</Text></View>
    <Text style={styles.dataTitle}>{appConfig.copy.backup.title}</Text>
    <View style={styles.rule} />
    <View style={styles.backupStatus}><Text style={styles.backupStatusLabel}>{formatLastExportLabel(lastExportAt)}</Text><Text style={styles.backupStatusCount}>{meals.length} {appConfig.unitName} · {photoCount} 张照片</Text></View>
    <Pressable accessibilityRole="button" onPress={() => openDetail('backup')} style={styles.backupAction}><View style={styles.backupActionHeader}><Text style={styles.backupActionTitle}>{appConfig.copy.backup.exportTitle}</Text><Text style={styles.backupActionArrow}>{appConfig.copy.backup.exportArrow}</Text></View><Text style={styles.backupActionCopy}>{appConfig.copy.backup.exportCopy}</Text></Pressable>
    <Pressable accessibilityRole="button" onPress={() => openDetail('restore')} style={styles.backupAction}><View style={styles.backupActionHeader}><Text style={styles.backupActionTitle}>{appConfig.copy.backup.restoreTitle}</Text><Text style={styles.backupActionArrow}>{appConfig.copy.backup.restoreArrow}</Text></View><Text style={styles.backupActionCopy}>{appConfig.copy.backup.restoreCopy}</Text></Pressable>
  </ScrollView>;
}

function PhotoComposer({ photo, onCancel, onDone, onDimensionsResolved }: { photo: PhotoComposition; onCancel: () => void; onDone: (photo: PhotoComposition) => void; onDimensionsResolved: (dimensions: PhotoDimensions) => void }) {
  useEffect(() => { setShellBackground('composer'); return () => setShellBackground('dark'); }, []);
  const { width: windowWidth } = useWindowDimensions();
  const frameWidth = Math.max(1, windowWidth - 40);
  const frameHeight = Math.max(1, Math.min(430, frameWidth * 1.12));
  const initialPhoto = normalizePhoto(photo);
  const [draft, setDraft] = useState(initialPhoto);
  const draftRef = useRef(initialPhoto);
  const startRef = useRef({ scale: initialPhoto.scale, offsetX: initialPhoto.offsetX, offsetY: initialPhoto.offsetY });
  const pinchDistanceRef = useRef(0);
  const updateDraft = (next: PhotoComposition) => { draftRef.current = next; setDraft(next); };
  const resolveDraftDimensions = (dimensions: PhotoDimensions) => {
    const next = { ...draftRef.current, originalWidth: dimensions.width, originalHeight: dimensions.height };
    updateDraft(next);
    onDimensionsResolved(dimensions);
  };
  const touchDistance = (event: GestureResponderEvent) => {
    const touches = event.nativeEvent.touches;
    if (touches.length < 2) return 0;
    const dx = touches[0].pageX - touches[1].pageX;
    const dy = touches[0].pageY - touches[1].pageY;
    return Math.sqrt(dx * dx + dy * dy);
  };
  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => hasIntrinsicDimensions(draftRef.current),
    onMoveShouldSetPanResponder: () => hasIntrinsicDimensions(draftRef.current),
    onPanResponderGrant: (event) => {
      startRef.current = { scale: draftRef.current.scale, offsetX: draftRef.current.offsetX, offsetY: draftRef.current.offsetY };
      pinchDistanceRef.current = touchDistance(event);
    },
    onPanResponderMove: (event, gesture) => {
      const distance = touchDistance(event);
      if (distance > 0) {
        if (pinchDistanceRef.current <= 0) { pinchDistanceRef.current = distance; startRef.current.scale = draftRef.current.scale; }
        updateDraft({ ...draftRef.current, scale: clamp(startRef.current.scale * distance / pinchDistanceRef.current, 1, 4) });
        return;
      }
      const offsetX = clamp(startRef.current.offsetX + gesture.dx / (frameWidth / 2), -1, 1);
      const offsetY = clamp(startRef.current.offsetY + gesture.dy / (frameHeight / 2), -1, 1);
      updateDraft({ ...draftRef.current, offsetX, offsetY });
    },
    onPanResponderRelease: () => { pinchDistanceRef.current = 0; },
    onPanResponderTerminate: () => { pinchDistanceRef.current = 0; },
  }), [frameHeight, frameWidth]);
  return <View style={[styles.composerApp, platformLayout.composerApp]}><StatusBar style="light" />
    <View style={styles.composerHeader}><Pressable hitSlop={12} onPress={onCancel}><Text style={styles.composerAction}>取消</Text></Pressable><Text style={styles.composerTitle}>调整照片</Text><Pressable hitSlop={12} onPress={() => onDone(draft)}><Text style={styles.composerAction}>完成</Text></Pressable></View>
    <View style={styles.composerStage}><PhotoGestureSurface enabled={hasIntrinsicDimensions(draft)} frameWidth={frameWidth} frameHeight={frameHeight} nativeHandlers={panResponder.panHandlers} onChange={updateDraft} photo={draft} style={[styles.composerFrame, { width: frameWidth, height: frameHeight }]}><ComposedPhoto photo={draft} frameWidth={frameWidth} frameHeight={frameHeight} onDimensionsResolved={resolveDraftDimensions} /></PhotoGestureSurface><View style={styles.composerControls}><Pressable hitSlop={12} onPress={() => updateDraft({ ...draftRef.current, rotation: normalizeRotation((draftRef.current.rotation ?? 0) + 1) })} style={styles.composerRotate}><Text style={styles.composerRotateText}>旋转 90°</Text></Pressable><Text style={styles.composerHint}>双指缩放 · 拖动调整位置</Text></View></View>
  </View>;
}

function CameraScreen({ onCancel, onCaptured }: { onCancel: () => void; onCaptured: (photo: { uri: string; width?: number; height?: number }) => Promise<void> }) {
  const camera = useRef<CameraView>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [capturing, setCapturing] = useState(false);
  useEffect(() => { setShellBackground('camera'); return () => setShellBackground('dark'); }, []);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      const active = state === 'active';
      setAppActive(active);
      if (!active) setCameraReady(false);
    });
    return () => subscription.remove();
  }, []);
  const capture = async () => {
    if (!cameraReady || !appActive || capturing) return;
    setCapturing(true);
    try {
      const photo = await camera.current?.takePictureAsync({ quality: 1 });
      if (photo) await onCaptured(photo);
    } finally {
      setCapturing(false);
    }
  };
  return <View style={styles.cameraWrap}><StatusBar style="light" />
    {appActive ? <CameraView ref={camera} style={styles.cameraPreview} facing="back" active mode="picture" onCameraReady={() => setCameraReady(true)} onMountError={({ message }) => { setCameraReady(false); Alert.alert('相机无法启动', message); }} /> : null}
    <Pressable onPress={onCancel} style={styles.cameraCancel}><Text style={styles.cameraText}>取消</Text></Pressable>
    <Pressable disabled={!cameraReady || capturing} onPress={capture} style={[styles.shutter, (!cameraReady || capturing) && styles.shutterDisabled]}><View /></Pressable>
  </View>;
}

function AddMeal({ meal, onCancel, onSave, onDelete }: { meal: Meal | null; onCancel: () => void; onSave: () => void; onDelete: () => Promise<void> }) {
  const nowAtOpen = useRef(new Date()).current;
  const draftIdentity = useRef(meal ? null : { id: `${nowAtOpen.getTime()}-${Math.random().toString(36).slice(2)}`, createdAt: nowAtOpen.toISOString() }).current;
  const initialSnapshot = useRef<MealFormSnapshot>({
    photos: (meal?.photos ?? []).map(normalizePhoto),
    food: meal?.foodText ?? '',
    note: meal?.note ?? '',
    type: meal?.mealType ?? defaultType(nowAtOpen),
    mealDate: meal?.mealDate ?? dateKey(nowAtOpen),
    mealTime: meal?.mealTime ?? timeKey(nowAtOpen),
  }).current;
  const [photos, setPhotos] = useState<PhotoComposition[]>(() => initialSnapshot.photos); const photosRef = useRef<PhotoComposition[]>(initialSnapshot.photos); const [food, setFood] = useState(initialSnapshot.food); const [note, setNote] = useState(initialSnapshot.note); const [type, setType] = useState<MealType>(initialSnapshot.type); const [mealDate, setMealDate] = useState(initialSnapshot.mealDate); const [mealTime, setMealTime] = useState(initialSnapshot.mealTime); const hasManualTypeSelection = useRef(false); const foodInputRef = useRef<TextInput>(null); const noteInputRef = useRef<TextInput>(null); const [cameraOpen, setCameraOpen] = useState(false); const [compositionIndex, setCompositionIndex] = useState<number | null>(null); const [pickingPhotos, setPickingPhotos] = useState(false); const pickingPhotosRef = useRef(false); const [saving, setSaving] = useState(false); const [deleting, setDeleting] = useState(false); const [permission, requestPermission] = useCameraPermissions(); const newPhotoUris = useRef(new Set<string>()); const initialPhotoUris = useRef(new Set(initialSnapshot.photos.map((photo) => photo.uri)));
  const syncWebTextareaHeight = (input: TextInput | null, minHeight: number) => {
    if (Platform.OS !== 'web' || !input) return;
    const node = input as unknown as { style?: { height?: string }; scrollHeight?: number };
    if (!node.style || typeof node.scrollHeight !== 'number') return;
    node.style.height = '0px';
    node.style.height = `${Math.max(minHeight, node.scrollHeight)}px`;
  };
  useLayoutEffect(() => { syncWebTextareaHeight(foodInputRef.current, 36); }, [food]);
  useLayoutEffect(() => { syncWebTextareaHeight(noteInputRef.current, 34); }, [note]);
  const updatePhotos = (updater: PhotoComposition[] | ((current: PhotoComposition[]) => PhotoComposition[])) => {
    setPhotos((current) => {
      const next = typeof updater === 'function' ? updater(current) : updater;
      photosRef.current = next;
      return next;
    });
  };
  const withPhotoPickLock = async (task: () => Promise<void>) => {
    if (pickingPhotosRef.current || saving || deleting) return;
    if (remainingPhotoSlots(photosRef.current.length) <= 0) return;
    pickingPhotosRef.current = true;
    setPickingPhotos(true);
    try { await task(); } finally { pickingPhotosRef.current = false; setPickingPhotos(false); }
  };
  const handleTimeChange = (nextTime: string) => {
    setMealTime(nextTime);
    setType((current) => resolveMealTypeOnTimeChange({ isEditing: Boolean(meal), hasManualTypeSelection: hasManualTypeSelection.current, currentType: current, nextMealTime: nextTime }));
  };
  const handleTypeSelect = (nextType: MealType) => {
    hasManualTypeSelection.current = true;
    setType(nextType);
  };
  const deletePhotoFile = async (uri: string) => { try { await photoRepository.deletePhoto(uri); } catch { /* A failed cleanup must not corrupt the saved Meal. */ } };
  const cleanupNewPhotos = async () => { await Promise.all(Array.from(newPhotoUris.current).map(deletePhotoFile)); newPhotoUris.current.clear(); };
  const cancel = async () => {
    if (saving || deleting || pickingPhotosRef.current) return;
    if (hasUnsavedMealChanges(initialSnapshot, { food, note, type, mealDate, mealTime, photos }) && !await confirmDiscard()) return;
    await cleanupNewPhotos();
    onCancel();
  };
  const persistPhotos = async (assets: Array<{ uri: string; width?: number; height?: number }>) => {
    const slots = remainingPhotoSlots(photosRef.current.length);
    const toPersist = assets.slice(0, slots);
    if (!toPersist.length) return;
    await photoRepository.ensurePhotoDirectory();
    const stored = await Promise.all(toPersist.map((asset) => photoRepository.persistPhoto(asset)));
    stored.forEach((photo) => newPhotoUris.current.add(photo.uri));
    const nextPhotos = [...photosRef.current, ...stored].slice(0, MAX_MEAL_PHOTOS);
    photosRef.current = nextPhotos;
    setPhotos(nextPhotos);
  };
  const persistWebPhotos = async (assets: PhotoInputAsset[]) => {
    if (!photoRepository.persistBlob) throw new Error('当前浏览器无法保存照片。');
    const slots = remainingPhotoSlots(photosRef.current.length);
    const toPersist = assets.slice(0, slots);
    if (!toPersist.length) return;
    const stored: PhotoComposition[] = [];
    try {
      for (const asset of toPersist) {
        stored.push(await photoRepository.persistBlob(asset.blob, {
          mimeType: asset.mimeType,
          originalWidth: asset.originalWidth,
          originalHeight: asset.originalHeight,
        }));
      }
    } catch (error) {
      await Promise.all(stored.map((photo) => deletePhotoFile(photo.uri)));
      throw error;
    }
    stored.forEach((photo) => newPhotoUris.current.add(photo.uri));
    const nextPhotos = [...photosRef.current, ...stored].slice(0, MAX_MEAL_PHOTOS);
    photosRef.current = nextPhotos;
    setPhotos(nextPhotos);
  };
  const runWebPhotoInput = async (load: () => Promise<PhotoInputAsset[]>) => {
    try {
      const selected = await load();
      if (selected.length) await persistWebPhotos(selected);
    } catch (error) {
      const message = error instanceof Error ? error.message : '照片没有保存，请重试。';
      showNotice('照片暂时无法使用', message);
    }
  };
  const choose = async () => {
    await withPhotoPickLock(async () => {
      const limit = remainingPhotoSlots(photosRef.current.length);
      if (limit <= 0) return;
      if (photoInputAvailability.selectPhotos) {
        await runWebPhotoInput(() => photoInputAvailability.selectPhotos!(limit));
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: limit, quality: 1 });
      if (!result.canceled) await persistPhotos(result.assets);
    });
  };
  const openCamera = async () => {
    await withPhotoPickLock(async () => {
      if (photoInputAvailability.capturePhoto) {
        await runWebPhotoInput(photoInputAvailability.capturePhoto);
        return;
      }
      const cameraPermission = permission?.granted ? permission : await requestPermission();
      if (!cameraPermission.granted) return showNotice('需要相机权限', '开启权限后即可拍下这一餐。');
      setCameraOpen(true);
    });
  };
  const save = async () => {
    if (saving || deleting || pickingPhotosRef.current) return;
    if (!photos.length) return showNotice(appConfig.copy.editor.missingPhotoTitle, appConfig.copy.editor.missingPhotoCopy);
    if (!food.trim()) return showNotice(appConfig.copy.editor.missingFoodTitle, appConfig.copy.editor.missingFoodCopy);
    if (!isValidMealDate(mealDate) || !isValidMealTime(mealTime)) return showNotice('日期或时间不正确', '请检查用餐日期和时间。');
    setSaving(true);
    try {
      const nextMeal: Meal = meal ? { ...meal, mealDate, mealTime, mealType: type, photos, foodText: food.trim(), note: note.trim() || null } : { id: draftIdentity!.id, createdAt: draftIdentity!.createdAt, mealDate, mealTime, mealType: type, photos, foodText: food.trim(), note: note.trim() || null };
      if (meal) await mealRepository.updateMeal(nextMeal); else await mealRepository.createMeal(nextMeal);
      const retainedUris = new Set(photos.map((photo) => photo.uri));
      const removedExistingPhotos = Array.from(initialPhotoUris.current).filter((uri) => !retainedUris.has(uri));
      await Promise.all(removedExistingPhotos.map(deletePhotoFile));
      newPhotoUris.current.clear();
      try { await onSave(); }
      catch { showNotice('记录已保存', '本地记录已经写入；列表刷新失败，请返回后重试查看。'); }
    } catch {
      showNotice('保存失败', '这条记录暂时没有保存，请重试。');
    } finally {
      setSaving(false);
    }
  };
  const deleteMeal = async () => {
    if (!meal || deleting || saving || pickingPhotosRef.current || !await confirmDelete()) return;
    setDeleting(true);
    try {
      await mealRepository.deleteMeal(meal.id);
      const cleanupUris = new Set([...initialPhotoUris.current, ...newPhotoUris.current, ...photos.map((photo) => photo.uri)]);
      await Promise.all(Array.from(cleanupUris).map(deletePhotoFile));
      newPhotoUris.current.clear();
      await onDelete();
    } catch {
      setDeleting(false);
      showNotice('删除失败', '这条记录暂时没有删除，请重试。');
    }
  };
  const removePhoto = async (index: number) => { const uri = photos[index].uri; updatePhotos((current) => current.filter((_, itemIndex) => itemIndex !== index)); if (newPhotoUris.current.has(uri)) { newPhotoUris.current.delete(uri); await deletePhotoFile(uri); } };
  const move = (index: number, direction: -1 | 1) => { const next = [...photos]; const target = index + direction; if (target < 0 || target >= next.length) return; [next[index], next[target]] = [next[target], next[index]]; updatePhotos(next); };
  if (cameraOpen && permission?.granted) return <CameraScreen onCancel={() => setCameraOpen(false)} onCaptured={async (photo) => { await withPhotoPickLock(async () => { await persistPhotos([photo]); }); setCameraOpen(false); }} />;
  if (compositionIndex !== null) return <PhotoComposer photo={photos[compositionIndex]} onCancel={() => setCompositionIndex(null)} onDimensionsResolved={(dimensions) => updatePhotos((current) => current.map((item, index) => index === compositionIndex ? { ...item, originalWidth: dimensions.width, originalHeight: dimensions.height } : item))} onDone={(photo) => { updatePhotos((current) => current.map((item, index) => index === compositionIndex ? photo : item)); setCompositionIndex(null); }} />;
  return <View style={styles.addApp}><StatusBar style="light" /><ScrollView style={styles.screenScroll} contentContainerStyle={[styles.addPage, platformLayout.addPage, styles.editorPage]} keyboardShouldPersistTaps="handled">
    <View style={styles.addNavigation}><Pressable hitSlop={12} onPress={() => void cancel()}><Text style={styles.addCancel}>取消</Text></Pressable></View>
    <Text style={[styles.addTitle, styles.editorTitle]}>{meal ? appConfig.copy.editor.editTitle : appConfig.copy.editor.addTitle}</Text>
    <View style={[styles.addPhotoSection, styles.editorPhotoSection]}>{photos.length ? <MealPhotoGrid compactHeight={174} photos={photos} onPhotoPress={setCompositionIndex} onDimensionsResolved={(index, dimensions) => updatePhotos((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, originalWidth: dimensions.width, originalHeight: dimensions.height } : item))} renderOverlay={(index) => <View style={[styles.photoControls, styles.editorPhotoControls]}><Pressable hitSlop={8} onPress={() => move(index, -1)}><Text style={[styles.photoControl, styles.editorPhotoControl]}>‹</Text></Pressable><Pressable hitSlop={8} onPress={() => removePhoto(index)}><Text style={[styles.remove, styles.editorRemove]}>×</Text></Pressable><Pressable hitSlop={8} onPress={() => move(index, 1)}><Text style={[styles.photoControl, styles.editorPhotoControl]}>›</Text></Pressable></View>} /> : <Pressable accessibilityRole="button" accessibilityLabel="选择照片" disabled={pickingPhotos || saving || deleting} onPress={() => void choose()} style={styles.photoEmpty}><View style={[styles.viewfinderCorner, styles.viewfinderTL]} /><View style={[styles.viewfinderCorner, styles.viewfinderTR]} /><View style={[styles.viewfinderCorner, styles.viewfinderBL]} /><View style={[styles.viewfinderCorner, styles.viewfinderBR]} /><Text style={styles.photoEmptyText}>＋</Text><Text style={styles.photoEmptyHint}>轻点放入照片 · 最多 6 张</Text></Pressable>}
      {photos.length > 0 && (photoInputAvailability.enabled ? <View style={[styles.photoActions, styles.editorPhotoActions]}><View style={styles.editorPhotoActionGroup}>{photos.length < MAX_MEAL_PHOTOS && photoInputAvailability.showCameraAction && <Pressable disabled={pickingPhotos || saving || deleting} onPress={openCamera} style={styles.photoAction}><Text style={styles.photoActionText}>拍照</Text></Pressable>}{photos.length < MAX_MEAL_PHOTOS && <Pressable disabled={pickingPhotos || saving || deleting} onPress={choose} style={[styles.photoAction, styles.editorPhotoAction]}><Text style={[styles.photoActionText, styles.editorPhotoActionText]}>选择照片</Text></Pressable>}</View><Text style={styles.photoCounter}>{photos.length} / {MAX_MEAL_PHOTOS}</Text></View> : <Text style={styles.webPhotoPlaceholder}>{photoInputAvailability.message}</Text>)}</View>
    <TextInput ref={foodInputRef} value={food} onChangeText={setFood} placeholder={appConfig.copy.editor.foodPlaceholder} placeholderTextColor="rgba(255, 255, 255, 0.28)" multiline numberOfLines={1} style={[styles.foodInput, styles.editorFoodInput]} />
    <MealDateTimeFields date={mealDate} time={mealTime} onDateChange={setMealDate} onTimeChange={handleTimeChange} />
    <View style={[styles.typeRow, styles.editorTypeRow]}>{appConfig.categories.map(({ id, label: item }) => <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: type === item }} onPress={() => handleTypeSelect(item)} style={[styles.typeChoice, styles.editorTypeChoice]}><Text style={[styles.typeText, styles.editorTypeText, type === item && styles.typeSelected]}>{item}</Text><View style={[styles.typeDot, type === item && styles.typeDotSelected]} /></Pressable>)}</View>
    <TextInput ref={noteInputRef} value={note} onChangeText={setNote} placeholder={appConfig.copy.editor.notePlaceholder} placeholderTextColor="rgba(255, 255, 255, 0.28)" multiline numberOfLines={1} style={[styles.noteInput, styles.editorNoteInput]} />
  </ScrollView><View nativeID="add-action-dock" style={[styles.addActionDock, platformLayout.addActionDock]}><Pressable disabled={saving || deleting} onPress={() => void save()} style={[styles.save, styles.editorSave, platformLayout.addSave, (saving || deleting) && styles.saveDisabled]}><Text style={[styles.saveText, styles.editorSaveText]}>{saving ? '正在保存…' : meal ? appConfig.copy.editor.saveEdit : appConfig.copy.editor.saveNew}</Text></Pressable>{meal ? <Pressable accessibilityRole="button" disabled={deleting || saving} onPress={() => void deleteMeal()} style={[styles.deleteMeal, styles.editorDeleteMeal]}><Text style={[styles.deleteMealText, styles.editorDeleteMealText, (deleting || saving) && styles.deleteMealDisabled]}>{deleting ? '正在删除…' : (appConfig.copy.editor.deleteAction || '删除这一餐')}</Text></Pressable> : null}</View></View>;
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: PAPER }, screenScroll: { flex: 1, minHeight: 0, width: '100%' }, brandSplash: { flex: 1, backgroundColor: PAPER, justifyContent: 'center', paddingHorizontal: 34 }, brandMark: { marginTop: -48 }, brandTitle: { color: INK, fontSize: 54, fontWeight: '400', letterSpacing: -2.8 }, brandRule: { width: 38, height: 1, backgroundColor: '#B94F38', marginTop: 24, marginBottom: 20 }, brandSubtitle: { color: '#555650', fontSize: 16, lineHeight: 25, letterSpacing: 0.2 }, brandIndex: { position: 'absolute', left: 34, bottom: Platform.select({ ios: 50, default: 32 }), color: '#898A84', fontSize: 10, letterSpacing: 1.8 }, startupError: { flex: 1, backgroundColor: PAPER, justifyContent: 'center', paddingHorizontal: 34 }, startupErrorTitle: { color: INK, fontSize: 25, letterSpacing: -0.6 }, startupErrorCopy: { color: '#666762', fontSize: 15, lineHeight: 23, marginTop: 12 }, startupRetry: { alignSelf: 'flex-start', borderBottomWidth: 1, borderColor: INK, paddingBottom: 5, marginTop: 30 }, startupRetryText: { color: INK, fontSize: 16 }, page: { paddingTop: Platform.select({ ios: 70, default: 44 }), paddingHorizontal: 20, paddingBottom: 110 }, topline: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, wordmark: { fontSize: 18, color: INK, letterSpacing: -0.4 }, monthBadgeRow: { flexDirection: 'row', alignItems: 'baseline', gap: 2 }, monthBadgeText: { color: '#858680', fontSize: 12, letterSpacing: 0.4 }, monthBadgeCount: { color: '#858680', fontSize: 12, fontFamily: MONO_FONT_FAMILY, letterSpacing: 0.2 }, caption: { color: INK, fontSize: 12 }, dateBlock: { marginTop: 42, flexDirection: 'row', alignItems: 'flex-end', gap: 16 }, dateBlockEmpty: { marginTop: 62 }, bigDay: { color: INK, fontSize: 76, lineHeight: 76, letterSpacing: -3, fontWeight: '200' }, dateMetaStack: { paddingBottom: 6 }, dateYearMonth: { color: '#858680', fontSize: 12.5, fontFamily: MONO_FONT_FAMILY, letterSpacing: 0.8 }, dateWeekday: { color: INK, fontSize: 14, fontWeight: '400', marginTop: 4, letterSpacing: 0.4 }, rule: { height: StyleSheet.hairlineWidth, backgroundColor: '#BDBEB7', marginTop: 18 }, mealItem: { paddingTop: 22 }, mealMeta: { color: INK, fontSize: 16, marginBottom: 12, letterSpacing: 0.2 }, photoGrid: { position: 'relative', width: '100%', overflow: 'hidden' }, mealPhotoFrame: { position: 'absolute', borderRadius: 4, backgroundColor: '#D7D6CF', overflow: 'hidden' }, photoFallback: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, backgroundColor: '#5E605A' }, foodText: { color: '#2F302D', fontSize: 15, fontWeight: '300', lineHeight: 24, letterSpacing: 0.3 }, note: { color: '#696A65', fontSize: 13.5, fontWeight: '300', marginTop: 4, lineHeight: 20 }, empty: { paddingTop: 76, alignItems: 'flex-start' }, emptyToday: { paddingTop: 30, alignItems: 'flex-start' }, emptyTodayCopy: { color: '#787973', fontSize: 14, fontWeight: '300', lineHeight: 22, letterSpacing: 0.2 }, emptyTitle: { fontSize: 20, fontWeight: '300', color: INK, letterSpacing: -0.3 }, emptyCopy: { color: '#666762', marginTop: 10, fontSize: 15, fontWeight: '400' }, emptyAction: { borderBottomWidth: 1, borderBottomColor: INK, marginTop: 30, paddingBottom: 5 }, emptyActionText: { color: INK, fontSize: 16 }, emptyTodayAction: { position: 'relative', zIndex: 2, borderWidth: 1, borderColor: INK, borderRadius: 6, backgroundColor: 'transparent', marginTop: 20, minHeight: 44, paddingVertical: 11, paddingHorizontal: 24, justifyContent: 'center', alignItems: 'center', ...(Platform.OS === 'web' ? ({ transitionProperty: 'background-color, color, border-color', transitionDuration: '0.15s', transitionTimingFunction: 'ease' } as object) : {}) }, emptyTodayActionPressed: { backgroundColor: '#262422', borderColor: '#262422' }, emptyTodayActionText: { color: INK, fontSize: 14, fontWeight: '400', letterSpacing: 0.4 }, emptyTodayActionTextPressed: { color: PAPER }, todayContentRow: { marginTop: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 16 }, todayContentMain: { flex: 1, minWidth: 0 }, todayPolaroidButton: { flexShrink: 0 }, polaroidActionText: { color: '#787973', fontSize: 12.5, letterSpacing: 0.2 }, nav: { height: Platform.select({ ios: 84, default: 70 }), flexShrink: 0, width: '100%', paddingBottom: Platform.select({ ios: 24, default: 10 }), paddingHorizontal: 48, backgroundColor: PAPER, borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#BDBEB7', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, navTab: { alignItems: 'center', justifyContent: 'center', paddingTop: 4 }, navText: { fontSize: 16, color: '#7A7B75' }, activeNav: { color: INK, fontWeight: '600' }, navDot: { width: 4, height: 4, borderRadius: 2, marginTop: 4, backgroundColor: 'transparent' }, navDotActive: { backgroundColor: '#B94F38' }, plus: { fontSize: 36, fontWeight: '200', color: INK, lineHeight: 40 }, historyTitle: { marginTop: 45, color: INK, fontSize: 48, fontWeight: '300', letterSpacing: -1.0 }, historyTopActions: { flexDirection: 'row', alignItems: 'center', gap: 10 }, historyTopSeparator: { color: '#BDBEB7', fontSize: 12 }, historyTopActionPrimary: { color: '#2F302D', fontSize: 13, fontWeight: '400', letterSpacing: 0.2 }, historyTopAction: { color: '#7A7B75', fontSize: 13, letterSpacing: 0.2 }, historyTools: { marginTop: 25, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#BDBEB7', minHeight: 54, flexDirection: 'row', alignItems: 'center' }, searchField: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }, searchIcon: { width: 15, height: 15, position: 'relative', flexShrink: 0 }, searchIconRing: { position: 'absolute', left: 0, top: 0, width: 11, height: 11, borderRadius: 5.5, borderWidth: 1.35, borderColor: '#666762' }, searchIconHandle: { position: 'absolute', right: 0.5, bottom: 1, width: 5, height: 1.35, backgroundColor: '#666762', transform: [{ rotate: '45deg' }] }, searchInput: { flex: 1, color: INK, fontSize: 16, paddingVertical: 14, paddingHorizontal: 0 }, historyToolActions: { flexDirection: 'row', alignItems: 'center', gap: 16 }, historyToolText: { color: '#555650', fontSize: 13, letterSpacing: 0.2 }, historyDateActionText: { color: '#2F302D', fontSize: 13, fontWeight: '400', letterSpacing: 0.2 }, historyContext: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 18 }, historyContextText: { color: '#666762', fontSize: 13, paddingTop: 18 }, backupReminderBar: { marginTop: 14, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: '#EAE9E3', borderRadius: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#D6D6CE', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, backupReminderText: { flex: 1, minWidth: 0, color: '#555650', fontSize: 12.5, fontWeight: '300', letterSpacing: 0.2 }, backupReminderActions: { flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 0 }, backupReminderAction: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#666762', paddingBottom: 1 }, backupReminderActionText: { color: INK, fontSize: 12.5, fontWeight: '400', letterSpacing: 0.2 }, backupReminderDismiss: { color: '#858680', fontSize: 16, lineHeight: 16 }, calendar: { paddingTop: 22, paddingBottom: 6 }, calendarHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, marginBottom: 15 }, calendarTitleButton: { minWidth: 130, alignItems: 'center', paddingVertical: 4 }, calendarTitle: { color: INK, fontSize: 18, letterSpacing: 0.4 }, calendarArrow: { color: INK, fontSize: 19 }, todayShortcut: { alignSelf: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#777872', paddingBottom: 3, marginBottom: 14 }, monthJumpPanel: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#BDBEB7', paddingVertical: 15, marginBottom: 16 }, monthJumpTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, yearInput: { width: 132, color: INK, fontSize: 20, letterSpacing: 2, borderBottomWidth: 1, borderColor: INK, paddingVertical: 7, paddingHorizontal: 0 }, yearError: { color: '#8C4939', fontSize: 12, marginTop: 7 }, monthGrid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 13 }, monthChoice: { width: '25%', minHeight: 38, justifyContent: 'center', alignItems: 'center' }, monthChoiceText: { color: INK, fontSize: 14 }, monthChoiceDisabled: { color: '#B3B4AE' }, calendarWeek: { flexDirection: 'row', marginBottom: 5 }, calendarWeekday: { width: '14.2857%', textAlign: 'center', color: '#777872', fontSize: 11 }, calendarGrid: { flexDirection: 'row', flexWrap: 'wrap' }, calendarDay: { width: '14.2857%', height: 42, alignItems: 'center', justifyContent: 'center' }, calendarDaySelected: { backgroundColor: INK, borderRadius: 2 }, calendarDayText: { color: INK, fontSize: 14 }, calendarDayOutside: { color: '#B3B4AE' }, calendarDayTextSelected: { color: PAPER }, calendarDot: { position: 'absolute', bottom: 6, width: 4, height: 4, borderRadius: 2, backgroundColor: '#B94F38' }, dayGroup: { paddingTop: 20 }, dayHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }, dayNumber: { color: INK, fontSize: 21, fontFamily: MONO_FONT_FAMILY, fontWeight: '300', letterSpacing: 0.6 }, historyMeal: { marginBottom: 18 }, historyCaptionRow: { marginTop: 14, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }, historyCaptionMain: { flex: 1 }, historyCaption: { color: '#2F302D', fontSize: 15, fontWeight: '300', lineHeight: 22, letterSpacing: 0.3 }, historyPolaroidButton: { paddingBottom: 2, flexShrink: 0 }, composerApp: { flex: 1, backgroundColor: '#171816', paddingTop: Platform.select({ ios: 60, default: 36 }) }, composerHeader: { height: 48, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, composerAction: { color: '#F3F2ED', fontSize: 16 }, composerTitle: { color: '#F3F2ED', fontSize: 18 }, composerStage: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingBottom: 56 }, composerFrame: { overflow: 'hidden', backgroundColor: '#30312E' }, composerControls: { flexDirection: 'row', alignItems: 'center', marginTop: 18 }, composerRotate: { borderWidth: 1, borderColor: '#5B5C57', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 5 }, composerRotateText: { color: '#E8E7E2', fontSize: 13 }, composerHint: { color: '#A6A7A2', fontSize: 13, marginTop: 0, marginLeft: 12 }, addApp: { flex: 1, backgroundColor: DARK }, addPage: { paddingTop: Platform.select({ ios: 63, default: 38 }), paddingHorizontal: 20, paddingBottom: 42 }, addHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, addCancel: { color: '#B4B5AF', fontSize: 15 }, addTitle: { color: '#F3F2ED', fontSize: 21 }, addPhotoSection: { marginTop: 38, minHeight: 230, justifyContent: 'center' }, photoLead: { color: '#E6E6E0', fontSize: 25, letterSpacing: -0.7, marginBottom: 25 }, photoActions: { flexDirection: 'row', gap: 10, marginTop: 12 }, photoAction: { borderWidth: StyleSheet.hairlineWidth, borderColor: '#999A94', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 3 }, photoActionText: { color: '#F3F2ED', fontSize: 15 }, photoControls: { position: 'absolute', zIndex: 2, bottom: 5, left: 5, right: 5, backgroundColor: 'rgba(20,20,18,0.65)', borderRadius: 3, paddingHorizontal: 8, paddingVertical: 4, flexDirection: 'row', justifyContent: 'space-between' }, photoControl: { color: '#fff', fontSize: 18 }, remove: { color: '#fff', fontSize: 21, lineHeight: 20 }, foodInput: { color: '#F3F2ED', fontSize: 27, lineHeight: 36, minHeight: 80, marginTop: 30, paddingTop: 4, paddingBottom: 8, paddingHorizontal: 0, overflow: 'hidden', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(243, 242, 237, 0.14)' }, typeRow: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 22 }, typeChoice: { width: '50%', minHeight: 42, justifyContent: 'center' }, typeText: { color: '#858680', fontSize: 16 }, typeSelected: { color: '#F3F2ED', fontWeight: '500' }, noteInput: { color: '#F3F2ED', fontSize: 16, lineHeight: 22, minHeight: 58, marginTop: 18, paddingTop: 4, paddingBottom: 8, paddingHorizontal: 0, overflow: 'hidden', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(243, 242, 237, 0.1)' }, save: { marginTop: 34, backgroundColor: '#F3F2ED', borderRadius: 4, paddingVertical: 20, alignItems: 'center' }, saveText: { color: DARK, fontSize: 19, fontWeight: '500' }, cameraWrap: { flex: 1, backgroundColor: '#000' }, cameraPreview: { flex: 1 }, cameraCancel: { position: 'absolute', top: 60, left: 24 }, cameraText: { color: '#fff', fontSize: 17 }, shutter: { position: 'absolute', bottom: 48, alignSelf: 'center', width: 70, height: 70, borderRadius: 35, borderWidth: 4, borderColor: '#fff', padding: 5 }, shutterDisabled: { opacity: 0.45 },
  deleteMeal: { alignSelf: 'center', marginTop: 54, marginBottom: 24, paddingVertical: 10, paddingHorizontal: 12 }, deleteMealText: { color: '#9A594A', fontSize: 14 }, deleteMealDisabled: { color: '#777872' }, saveDisabled: { opacity: 0.55 }, loadMore: { alignSelf: 'center', paddingVertical: 16, paddingHorizontal: 20, marginTop: 8 }, loadMoreText: { color: '#555650', fontSize: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#555650', paddingBottom: 3 }, dataBackupEntry: { marginTop: 34, paddingTop: 18, borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#BDBEB7' }, dataBackupEntryText: { color: '#555650', fontSize: 14 }, dataBackupEntryHint: { color: '#898A84', fontSize: 12, marginTop: 5 }, dataPage: { paddingTop: Platform.select({ ios: 70, default: 44 }), paddingHorizontal: 20, paddingBottom: 52, backgroundColor: PAPER, flexGrow: 1 }, dataHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, dataBack: { color: '#555650', fontSize: 15 }, dataTitle: { color: INK, fontSize: 42, letterSpacing: -1.2, fontWeight: '300', marginTop: 46 }, backupStatus: { paddingVertical: 25, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#BDBEB7' }, backupStatusLabel: { color: INK, fontSize: 16 }, backupStatusCount: { color: '#777872', fontSize: 13, marginTop: 7 }, backupAction: { paddingVertical: 25, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#BDBEB7' }, backupActionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, backupActionTitle: { color: INK, fontSize: 19, letterSpacing: -0.2 }, backupActionArrow: { color: '#898A84', fontSize: 13, letterSpacing: 0.4 }, backupActionCopy: { color: '#666762', fontSize: 14, lineHeight: 21, marginTop: 8, maxWidth: 310 }, dataLead: { color: INK, fontSize: 22, lineHeight: 34, letterSpacing: -0.5, marginTop: 30 }, dataCopy: { color: '#666762', fontSize: 15, lineHeight: 24, marginTop: 20 }, preparing: { alignSelf: 'flex-start', marginTop: 38 }, preparingText: { color: '#777872', fontSize: 13 }, webPhotoPlaceholder: { color: '#A6A7A2', fontSize: 13, lineHeight: 20 }, editorPage: {}, addNavigation: { minHeight: 28, justifyContent: 'center' }, editorTitle: { fontSize: 32, lineHeight: 39, fontWeight: '300', letterSpacing: -0.65, marginTop: 18 }, addRule: { height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(243, 242, 237, 0.12)', marginTop: 11 }, editorPhotoSection: { marginTop: 18, minHeight: 0, justifyContent: 'flex-start' }, photoLabel: { color: '#A6A7A2', fontSize: 13, marginBottom: 8 }, photoEmpty: { position: 'relative', height: 148, backgroundColor: '#20211F', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(243, 242, 237, 0.14)', justifyContent: 'center', alignItems: 'center', borderRadius: 4 }, viewfinderCorner: { position: 'absolute', width: 12, height: 12, borderColor: 'rgba(243, 242, 237, 0.34)' }, viewfinderTL: { top: 12, left: 12, borderTopWidth: 1, borderLeftWidth: 1 }, viewfinderTR: { top: 12, right: 12, borderTopWidth: 1, borderRightWidth: 1 }, viewfinderBL: { bottom: 12, left: 12, borderBottomWidth: 1, borderLeftWidth: 1 }, viewfinderBR: { bottom: 12, right: 12, borderBottomWidth: 1, borderRightWidth: 1 }, photoEmptyText: { color: 'rgba(243, 242, 237, 0.72)', fontSize: 28, lineHeight: 30, fontWeight: '200' }, photoEmptyHint: { color: '#858680', fontSize: 12, letterSpacing: 0.4, marginTop: 7 }, editorPhotoActions: { marginTop: 10, alignItems: 'center', justifyContent: 'space-between' }, editorPhotoActionGroup: { flexDirection: 'row', alignItems: 'center', gap: 14 }, editorPhotoAction: { borderWidth: 0, paddingVertical: 0, paddingHorizontal: 0, minHeight: 32, justifyContent: 'center' }, editorPhotoActionText: { color: '#D8D8D2', fontSize: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(243, 242, 237, 0.28)', paddingBottom: 2 }, photoCounter: { color: '#7D7E78', fontSize: 12, letterSpacing: 0.6 }, editorPhotoControls: { bottom: 2, left: 4, right: 4, backgroundColor: 'transparent', paddingHorizontal: 4, paddingVertical: 0, opacity: 0.62 }, editorPhotoControl: { color: 'rgba(255,255,255,0.78)', fontSize: 16, lineHeight: 18 }, editorRemove: { color: 'rgba(255,255,255,0.78)', fontSize: 17, lineHeight: 18 }, editorFoodInput: { fontSize: 18, lineHeight: 24, minHeight: 36, marginTop: 14 }, editorTypeRow: { flexWrap: 'nowrap', marginTop: 18, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(243, 242, 237, 0.1)', paddingBottom: 12 }, editorTypeChoice: { width: '25%', minHeight: 34, alignItems: 'center', justifyContent: 'center' }, editorTypeText: { fontSize: 15 }, typeDot: { width: 4, height: 4, borderRadius: 2, marginTop: 6, backgroundColor: 'transparent' }, typeDotSelected: { backgroundColor: '#B94F38' }, editorNoteInput: { color: '#C8C8C3', fontSize: 16, minHeight: 34, marginTop: 10 }, addActionDock: { flexShrink: 0, width: '100%', backgroundColor: DARK, borderTopWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(243, 242, 237, 0.08)', paddingHorizontal: 20, paddingTop: 12, paddingBottom: Platform.select({ ios: 14, default: 10 }) }, editorSave: { marginTop: 0, minHeight: 48, justifyContent: 'center' }, editorSaveText: { fontSize: 16, letterSpacing: 0.4 }, editorDeleteMeal: { alignSelf: 'stretch', minHeight: 44, marginTop: 8, marginBottom: 0, paddingVertical: 0, paddingHorizontal: 0, justifyContent: 'center', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(185, 79, 56, 0.28)' }, editorDeleteMealText: { color: '#C4634D', fontSize: 14 },
});
