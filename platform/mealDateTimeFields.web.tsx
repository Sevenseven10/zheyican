import { StyleSheet, Text, View } from 'react-native';
import type { CSSProperties } from 'react';

type Props = {
  date: string;
  time: string;
  onDateChange: (value: string) => void;
  onTimeChange: (value: string) => void;
};

const inputStyle: CSSProperties = { color: '#F3F2ED', background: 'transparent', border: 0, borderRadius: 0, padding: 0, fontSize: 16, flex: 1, minWidth: 0, colorScheme: 'dark', fontVariantNumeric: 'tabular-nums' };

export function MealDateTimeFields({ date, time, onDateChange, onTimeChange }: Props) {
  return <View style={styles.row}>
    <View style={styles.dateField}><Text style={styles.label}>日期</Text><input aria-label="用餐日期" type="date" value={date} onChange={(event) => onDateChange(event.currentTarget.value)} style={inputStyle} /></View>
    <View style={styles.timeField}><Text style={styles.label}>时间</Text><input aria-label="用餐时间" type="time" value={time} onChange={(event) => onTimeChange(event.currentTarget.value)} style={inputStyle} /></View>
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 22, marginTop: 18 },
  dateField: { flex: 1.35, flexDirection: 'row', alignItems: 'center', minWidth: 0, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(243, 242, 237, 0.14)' },
  timeField: { flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(243, 242, 237, 0.14)' },
  label: { color: '#858680', fontSize: 12, marginRight: 8, flexShrink: 0 },
});
