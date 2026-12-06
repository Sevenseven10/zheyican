import { Alert } from 'react-native';

export function showNotice(title: string, message?: string) {
  Alert.alert(title, message);
}
