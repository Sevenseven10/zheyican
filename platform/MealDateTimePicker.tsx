import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { isValidMealTime } from '../domain/meal';
import { buildCalendarMonth, dateKeyFromParts, monthFromYearAndIndex, shiftMonth } from '../historyQuery';
import {
  formatDisplayDate,
  formatTimeParts,
  HOURS,
  MINUTES,
  parseDateToMonth,
  parseTimeParts,
  wheelIndexFromOffset,
} from './mealDateTimePickerLogic';

type Props = {
  date: string;
  time: string;
  onDateChange: (value: string) => void;
  onTimeChange: (value: string) => void;
};

type ActivePanel = 'date' | 'time' | null;

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const MONTHS = Array.from({ length: 12 }, (_, index) => index);
const EMPTY_DATES = new Set<string>();
const WHEEL_ITEM_HEIGHT = 44;
const WHEEL_VISIBLE_COUNT = 5;
const WHEEL_HEIGHT = WHEEL_ITEM_HEIGHT * WHEEL_VISIBLE_COUNT;
const WHEEL_SPACER = WHEEL_ITEM_HEIGHT * 2;
const pad = (value: number) => String(value).padStart(2, '0');

const webWheelScrollStyle = Platform.OS === 'web'
  ? ({ scrollSnapType: 'y mandatory', overscrollBehavior: 'contain' } as unknown as ViewStyle)
  : undefined;
const webWheelItemStyle = Platform.OS === 'web'
  ? ({ scrollSnapAlign: 'center' } as unknown as ViewStyle)
  : undefined;

function WheelColumn({
  values,
  selected,
  onSelect,
  unitLabel,
  visible,
}: {
  values: number[];
  selected: number;
  onSelect: (value: number) => void;
  unitLabel: string;
  visible: boolean;
}) {
  const scrollRef = useRef<ScrollView>(null);
  const readyRef = useRef(false);
  const lastReportedRef = useRef(selected);
  lastReportedRef.current = selected;

  const scrollToValue = (value: number, animated: boolean) => {
    scrollRef.current?.scrollTo({ y: value * WHEEL_ITEM_HEIGHT, animated });
  };

  useLayoutEffect(() => {
    if (!visible) {
      readyRef.current = false;
      return;
    }
    readyRef.current = false;
    scrollToValue(selected, false);
    let cancelled = false;
    const finish = () => {
      if (cancelled) return;
      scrollToValue(selected, false);
      readyRef.current = true;
    };
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(finish) : null;
    const timer = raf === null ? setTimeout(finish, 0) : null;
    return () => {
      cancelled = true;
      if (raf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      if (timer !== null) clearTimeout(timer);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible || !readyRef.current) return;
    const node = scrollRef.current?.getScrollableNode?.() as { scrollTop?: unknown } | null | undefined;
    if (typeof node?.scrollTop === 'number') {
      const currentIdx = wheelIndexFromOffset(node.scrollTop, WHEEL_ITEM_HEIGHT, values.length);
      if (currentIdx !== selected) scrollToValue(selected, true);
    }
  }, [selected, values.length, visible]);

  const handleScrollOffset = (offsetY: number) => {
    if (!readyRef.current) return;
    const next = wheelIndexFromOffset(offsetY, WHEEL_ITEM_HEIGHT, values.length);
    if (next !== lastReportedRef.current) {
      lastReportedRef.current = next;
      onSelect(next);
    }
  };

  return (
    <ScrollView
      ref={scrollRef}
      style={[styles.wheelColumn, webWheelScrollStyle]}
      contentContainerStyle={styles.wheelContent}
      showsVerticalScrollIndicator={false}
      snapToInterval={WHEEL_ITEM_HEIGHT}
      decelerationRate="fast"
      scrollEventThrottle={16}
      onScroll={(event) => handleScrollOffset(event.nativeEvent.contentOffset.y)}
      onMomentumScrollEnd={(event) => handleScrollOffset(event.nativeEvent.contentOffset.y)}
    >
      <View style={styles.wheelSpacer} />
      {values.map((value) => {
        const distance = Math.abs(value - selected);
        return (
          <Pressable
            key={value}
            accessibilityRole="button"
            accessibilityLabel={`${pad(value)}${unitLabel}`}
            accessibilityState={{ selected: distance === 0 }}
            onPress={() => {
              lastReportedRef.current = value;
              onSelect(value);
              scrollToValue(value, true);
            }}
            style={[styles.wheelItem, webWheelItemStyle]}
          >
            <Text
              style={[
                styles.wheelText,
                distance === 0 ? styles.wheelTextSelected : distance === 1 ? styles.wheelTextNear : styles.wheelTextFar,
              ]}
            >
              {pad(value)}
            </Text>
          </Pressable>
        );
      })}
      <View style={styles.wheelSpacer} />
    </ScrollView>
  );
}

export function MealDateTimeFields({ date, time, onDateChange, onTimeChange }: Props) {
  const [panel, setPanel] = useState<ActivePanel>(null);
  const [calendarMonth, setCalendarMonth] = useState<Date>(() => parseDateToMonth(date));
  const [monthJumpOpen, setMonthJumpOpen] = useState(false);
  const [jumpYear, setJumpYear] = useState<number>(() => parseDateToMonth(date).getFullYear());

  const todayDate = new Date();
  const todayKey = dateKeyFromParts(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate());
  const calendarDays = useMemo(() => buildCalendarMonth(calendarMonth, EMPTY_DATES), [calendarMonth]);
  const { hour: selectedHour, minute: selectedMinute } = parseTimeParts(time, todayDate);

  const closePanel = () => {
    setMonthJumpOpen(false);
    setPanel(null);
  };

  const openDatePanel = () => {
    const targetMonth = parseDateToMonth(date);
    setCalendarMonth(targetMonth);
    setJumpYear(targetMonth.getFullYear());
    setMonthJumpOpen(false);
    setPanel('date');
  };

  const openTimePanel = () => {
    setMonthJumpOpen(false);
    setPanel('time');
  };

  const selectDate = (nextDate: string) => {
    onDateChange(nextDate);
    closePanel();
  };

  const moveCalendar = (delta: number) => {
    setCalendarMonth((month) => {
      const next = shiftMonth(month, delta);
      setJumpYear(next.getFullYear());
      return next;
    });
  };

  const toggleMonthJump = () => {
    setJumpYear(calendarMonth.getFullYear());
    setMonthJumpOpen((open) => !open);
  };

  const shiftJumpYear = (delta: number) => {
    setJumpYear((year) => Math.min(2100, Math.max(1900, year + delta)));
  };

  const jumpToMonth = (monthIndex: number) => {
    const target = monthFromYearAndIndex(jumpYear, monthIndex);
    if (!target) return;
    setCalendarMonth(target);
    setMonthJumpOpen(false);
  };

  const selectToday = () => {
    const now = new Date();
    const key = dateKeyFromParts(now.getFullYear(), now.getMonth(), now.getDate());
    setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1, 12));
    setJumpYear(now.getFullYear());
    onDateChange(key);
    closePanel();
  };

  const selectNowTime = () => {
    const now = new Date();
    onTimeChange(formatTimeParts(now.getHours(), now.getMinutes()));
  };

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="用餐日期"
          accessibilityState={{ expanded: panel === 'date' }}
          onPress={openDatePanel}
          style={[styles.dateField, panel === 'date' && styles.fieldActive]}
        >
          <Text style={[styles.label, panel === 'date' && styles.labelActive]}>日期</Text>
          <Text style={styles.value}>{formatDisplayDate(date)}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="用餐时间"
          accessibilityState={{ expanded: panel === 'time' }}
          onPress={openTimePanel}
          style={[styles.timeField, panel === 'time' && styles.fieldActive]}
        >
          <Text style={[styles.label, panel === 'time' && styles.labelActive]}>时间</Text>
          <Text style={styles.value}>{isValidMealTime(time) ? time : formatTimeParts(selectedHour, selectedMinute)}</Text>
        </Pressable>
      </View>

      <Modal transparent visible={panel !== null} animationType="fade" onRequestClose={closePanel}>
        <View style={styles.modalRoot}>
          <Pressable accessibilityRole="button" accessibilityLabel="关闭选择弹窗" onPress={closePanel} style={styles.backdrop} />
          {panel === 'date' ? (
            <View style={styles.dialog}>
              <View style={styles.dialogBody}>
                <View style={styles.calendarHeader}>
                  <Pressable accessibilityRole="button" accessibilityLabel="上个月" hitSlop={12} onPress={() => moveCalendar(-1)}>
                    <Text style={styles.calendarArrow}>←</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="选择年月" hitSlop={10} onPress={toggleMonthJump} style={styles.calendarTitleButton}>
                    <Text style={styles.calendarTitle}>{calendarMonth.getFullYear()}年 {calendarMonth.getMonth() + 1}月 ⌄</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="下个月" hitSlop={12} onPress={() => moveCalendar(1)}>
                    <Text style={styles.calendarArrow}>→</Text>
                  </Pressable>
                </View>

                {monthJumpOpen ? (
                  <View style={styles.monthJumpPanel}>
                    <View style={styles.yearStepper}>
                      <Pressable accessibilityRole="button" accessibilityLabel="上一年" hitSlop={12} onPress={() => shiftJumpYear(-1)}>
                        <Text style={styles.yearArrow}>←</Text>
                      </Pressable>
                      <Text style={styles.yearDisplay}>{jumpYear}年</Text>
                      <Pressable accessibilityRole="button" accessibilityLabel="下一年" hitSlop={12} onPress={() => shiftJumpYear(1)}>
                        <Text style={styles.yearArrow}>→</Text>
                      </Pressable>
                    </View>
                    <View style={styles.monthGrid}>
                      {MONTHS.map((monthIndex) => {
                        const isCurrent = calendarMonth.getFullYear() === jumpYear && calendarMonth.getMonth() === monthIndex;
                        return (
                          <Pressable
                            key={monthIndex}
                            accessibilityRole="button"
                            accessibilityLabel={`${monthIndex + 1}月`}
                            onPress={() => jumpToMonth(monthIndex)}
                            style={[styles.monthChoice, isCurrent && styles.cellSelected]}
                          >
                            <Text style={[styles.monthChoiceText, isCurrent && styles.cellTextSelected]}>{monthIndex + 1}月</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : (
                  <>
                    <View style={styles.calendarWeek}>
                      {WEEKDAYS.map((day) => <Text key={day} style={styles.calendarWeekday}>{day}</Text>)}
                    </View>
                    <View style={styles.calendarGrid}>
                      {calendarDays.map((day) => {
                        const isSelected = date === day.date;
                        const isToday = day.date === todayKey;
                        return (
                          <Pressable
                            key={day.date}
                            accessibilityRole="button"
                            accessibilityLabel={day.date}
                            accessibilityState={{ selected: isSelected }}
                            onPress={() => selectDate(day.date)}
                            style={[styles.calendarDay, isSelected && styles.cellSelected]}
                          >
                            <Text style={[styles.calendarDayText, !day.inMonth && styles.calendarDayOutside, isSelected && styles.cellTextSelected]}>
                              {day.day}
                            </Text>
                            {isToday && !isSelected ? <View style={styles.todayDot} /> : null}
                          </Pressable>
                        );
                      })}
                    </View>
                  </>
                )}
              </View>
              <View style={styles.dialogFooter}>
                <Pressable accessibilityRole="button" hitSlop={10} onPress={selectToday}>
                  <Text style={styles.footerSecondary}>回到今天</Text>
                </Pressable>
                <Pressable accessibilityRole="button" hitSlop={10} onPress={closePanel}>
                  <Text style={styles.footerPrimary}>完成</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {panel === 'time' ? (
            <View style={[styles.dialog, styles.timeDialog]}>
              <View style={styles.wheelStage}>
                <View pointerEvents="none" style={styles.wheelHighlight} />
                <WheelColumn
                  values={HOURS}
                  selected={selectedHour}
                  onSelect={(nextHour) => onTimeChange(formatTimeParts(nextHour, selectedMinute))}
                  unitLabel="时"
                  visible={panel === 'time'}
                />
                <Text pointerEvents="none" style={styles.wheelColon}>:</Text>
                <WheelColumn
                  values={MINUTES}
                  selected={selectedMinute}
                  onSelect={(nextMinute) => onTimeChange(formatTimeParts(selectedHour, nextMinute))}
                  unitLabel="分"
                  visible={panel === 'time'}
                />
              </View>
              <View style={styles.dialogFooter}>
                <Pressable accessibilityRole="button" hitSlop={10} onPress={selectNowTime}>
                  <Text style={styles.footerSecondary}>此刻</Text>
                </Pressable>
                <Pressable accessibilityRole="button" hitSlop={10} onPress={closePanel}>
                  <Text style={styles.footerPrimary}>完成</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginTop: 18 },
  row: { flexDirection: 'row', gap: 22 },
  dateField: { flex: 1.35, flexDirection: 'row', alignItems: 'center', minWidth: 0, paddingBottom: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(243, 242, 237, 0.14)' },
  timeField: { flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0, paddingBottom: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(243, 242, 237, 0.14)' },
  fieldActive: { borderColor: 'rgba(243, 242, 237, 0.45)' },
  label: { color: '#858680', fontSize: 12, marginRight: 8, flexShrink: 0 },
  labelActive: { color: '#D8D8D2' },
  value: { color: '#F3F2ED', fontSize: 16, fontVariant: ['tabular-nums'] },
  modalRoot: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 22 },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(14, 15, 13, 0.72)' },
  dialog: { width: '100%', maxWidth: 344, backgroundColor: '#2B2C29', borderRadius: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(243, 242, 237, 0.14)', overflow: 'hidden' },
  timeDialog: { maxWidth: 300 },
  dialogBody: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 12 },
  dialogFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 14, borderTopWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(243, 242, 237, 0.1)' },
  footerSecondary: { color: '#9E9F99', fontSize: 14 },
  footerPrimary: { color: '#F3F2ED', fontSize: 14, fontWeight: '500' },
  calendarHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, marginBottom: 14 },
  calendarTitleButton: { minWidth: 130, alignItems: 'center', paddingVertical: 4 },
  calendarTitle: { color: '#F3F2ED', fontSize: 17, letterSpacing: 0.4 },
  calendarArrow: { color: '#D8D8D2', fontSize: 18 },
  monthJumpPanel: { paddingTop: 4, paddingBottom: 8 },
  yearStepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, marginBottom: 12 },
  yearArrow: { color: '#B4B5AF', fontSize: 16 },
  yearDisplay: { color: '#F3F2ED', fontSize: 16, letterSpacing: 1, fontVariant: ['tabular-nums'] },
  monthGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  monthChoice: { width: '25%', height: 42, justifyContent: 'center', alignItems: 'center' },
  monthChoiceText: { color: '#D8D8D2', fontSize: 14 },
  calendarWeek: { flexDirection: 'row', marginBottom: 4 },
  calendarWeekday: { width: '14.2857%', textAlign: 'center', color: '#858680', fontSize: 11 },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  calendarDay: { width: '14.2857%', height: 36, alignItems: 'center', justifyContent: 'center' },
  calendarDayText: { color: '#F3F2ED', fontSize: 14, fontVariant: ['tabular-nums'] },
  calendarDayOutside: { color: '#5D5E59' },
  todayDot: { position: 'absolute', bottom: 4, width: 4, height: 4, borderRadius: 2, backgroundColor: '#B94F38' },
  cellSelected: { backgroundColor: '#F3F2ED', borderRadius: 2 },
  cellTextSelected: { color: '#20211F', fontWeight: '500' },
  wheelStage: { position: 'relative', height: WHEEL_HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, marginVertical: 10 },
  wheelHighlight: { position: 'absolute', left: 18, right: 18, top: WHEEL_SPACER, height: WHEEL_ITEM_HEIGHT, backgroundColor: 'rgba(243, 242, 237, 0.08)', borderRadius: 4 },
  wheelColumn: { flex: 1, height: WHEEL_HEIGHT },
  wheelContent: { alignItems: 'center' },
  wheelSpacer: { height: WHEEL_SPACER },
  wheelItem: { width: '100%', height: WHEEL_ITEM_HEIGHT, justifyContent: 'center', alignItems: 'center' },
  wheelText: { fontVariant: ['tabular-nums'] },
  wheelTextSelected: { color: '#F3F2ED', fontSize: 21, fontWeight: '500' },
  wheelTextNear: { color: '#9C9D97', fontSize: 17 },
  wheelTextFar: { color: '#5A5B56', fontSize: 15 },
  wheelColon: { color: '#B4B5AF', fontSize: 19, marginHorizontal: 4, paddingBottom: 2 },
});
