import { Alert } from 'react-native';

export function confirmDiscard(): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      '放弃未保存的修改？',
      '离开后，未保存的照片和文字改动都会丢失。',
      [
        { text: '继续编辑', style: 'cancel', onPress: () => resolve(false) },
        { text: '放弃修改', style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
