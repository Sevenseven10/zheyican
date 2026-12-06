import { StyleSheet, Text, TextInput, View } from 'react-native';

type Props = {
  date: string;
  time: string;
  onDateChange: (value: string) => void;
  onTimeChange: (value: string) => void;
};

/** Native keeps a dependency-free fallback; the web implementation uses native HTML controls. */
export function MealDateTimeFields({ date, time, onDateChange, onTimeChange }: Props) {
  return <View style={styles.row}>
    <View style={styles.field}><Text style={styles.label}>日期</Text><TextInput value={date} onChangeText={onDateChange} placeholder="YYYY-MM-DD" placeholderTextColor="#777872" style={styles.input} /></View>
    <View style={styles.field}><Text style={styles.label}>时间</Text><TextInput value={time} onChangeText={onTimeChange} placeholder="HH:MM" placeholderTextColor="#777872" style={styles.input} /></View>
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 22, marginTop: 18 },
  field: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(243, 242, 237, 0.14)' },
  label: { color: '#858680', fontSize: 12, marginRight: 8, flexShrink: 0 },
  input: { color: '#F3F2ED', flex: 1, paddingVertical: 0 },
});
