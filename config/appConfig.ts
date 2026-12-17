import type { MealType } from '../domain/meal';

export type AppCategoryConfig = {
  id: string;
  label: MealType;
  en: string;
  /** Whether this category always appears in the monthly receipt summary even when count is 0. */
  alwaysShowInReceipt: boolean;
};

export type AppConfig = {
  /** Storage & export namespace. Keep "zheyican" for existing data compatibility; change when cloning a new themed app. */
  storageNamespace: string;
  appName: string;
  appSubtitle: string;
  splashSubtitle: string;
  splashIndex: string;
  unitName: string;
  unitEn: string;
  categories: readonly AppCategoryConfig[];
  copy: {
    nav: {
      today: string;
      history: string;
    };
    today: {
      mark: string;
      emptyTitle: string;
      emptyCopy: string;
      emptyAction: string;
    };
    history: {
      title: string;
      searchPlaceholder: string;
      searchLabel: string;
      emptyTimelineTitle: string;
      emptyTimelineCopy: string;
      emptySearchTitle: string;
      emptySearchAction: string;
      receiptEntry: string;
      backupEntry: string;
      backupEntryHint: string;
      backupReminderText: string;
      backupReminderAction: string;
      backupReminderDismissLabel: string;
      polaroidEntry: string;
    };
    editor: {
      addTitle: string;
      editTitle: string;
      foodPlaceholder: string;
      notePlaceholder: string;
      saveNew: string;
      saveEdit: string;
      deleteAction: string;
      missingPhotoTitle: string;
      missingPhotoCopy: string;
      missingFoodTitle: string;
      missingFoodCopy: string;
    };
    backup: {
      title: string;
      exportTitle: string;
      exportArrow: string;
      exportCopy: string;
      exportLead: string;
      restoreTitle: string;
      restoreArrow: string;
      restoreCopy: string;
      restoreLead: string;
    };
  };
  receipt: {
    modalTitle: string;
    titleSuffix: string;
    storeName: string;
    barcodePrefix: string;
    featuredTitle: string;
    totalLabel: string;
    emptyMonthCopy: string;
    quote: string;
    signature: string;
    saveButton: string;
  };
  polaroid: {
    modalTitle: string;
    signature: string;
    saveButton: string;
  };
};

export const appConfig: AppConfig = {
  storageNamespace: 'zheyican',
  appName: '这一餐',
  appSubtitle: '私人三餐照片日记',
  splashSubtitle: '记住这一餐，也记住这一天。',
  splashIndex: 'MEAL MEMORY · V1.0',
  unitName: '餐',
  unitEn: 'MEALS',
  categories: [
    { id: 'breakfast', label: '早餐', en: 'BREAKFAST', alwaysShowInReceipt: true },
    { id: 'lunch', label: '午餐', en: 'LUNCH', alwaysShowInReceipt: true },
    { id: 'dinner', label: '晚餐', en: 'DINNER', alwaysShowInReceipt: true },
    { id: 'snack', label: '加餐', en: 'SNACK', alwaysShowInReceipt: false },
  ],
  copy: {
    nav: {
      today: '今天',
      history: '历史',
    },
    today: {
      mark: '今天',
      emptyTitle: '今天还没有留下照片',
      emptyCopy: '吃完这一餐，再慢慢记下来。',
      emptyAction: '+ 记一餐',
    },
    history: {
      title: '往前翻',
      searchPlaceholder: '搜索吃过什么',
      searchLabel: '搜索吃过什么',
      emptyTimelineTitle: '还没有过去的餐次',
      emptyTimelineCopy: '从今天开始，慢慢留下一卷生活。',
      emptySearchTitle: '没有找到这一餐',
      emptySearchAction: '返回全部历史',
      receiptEntry: '月度小票',
      backupEntry: '数据与备份',
      backupEntryHint: '为以后的记录留一份副本',
      backupReminderText: '数据仅存本地，记得偶尔备份',
      backupReminderAction: '去备份',
      backupReminderDismissLabel: '暂时关闭备份提醒',
      polaroidEntry: '制成相纸',
    },
    editor: {
      addTitle: '添加一餐',
      editTitle: '编辑这一餐',
      foodPlaceholder: '吃了什么？写一句话，或用空格列菜名',
      notePlaceholder: '备注（可选）',
      saveNew: '保存这一餐',
      saveEdit: '保存修改',
      deleteAction: '删除这一餐',
      missingPhotoTitle: '先放一张照片',
      missingPhotoCopy: '一餐至少需要一张照片。',
      missingFoodTitle: '写下吃了什么',
      missingFoodCopy: '用一句话留住这一餐。',
    },
    backup: {
      title: '数据与备份',
      exportTitle: '备份这一餐',
      exportArrow: '导出 →',
      exportCopy: '将照片和用餐记录整理成备份文件，可保存到网盘或其他位置。',
      exportLead: '将照片和用餐记录整理成多个小型备份包，分批保存到网盘或其他位置。',
      restoreTitle: '恢复备份',
      restoreArrow: '导入 →',
      restoreCopy: '从以前保存的「这一餐」备份中恢复记录。',
      restoreLead: '选择一套完整的备份分卷后，会先全部验证，再逐卷合并恢复。',
    },
  },
  receipt: {
    modalTitle: '月度小票',
    titleSuffix: '食事清单',
    storeName: '这一餐',
    barcodePrefix: 'ZHEYICAN',
    featuredTitle: '★ 本月精选',
    totalLabel: '总计餐数 / TOTAL',
    emptyMonthCopy: '本月还没有留下用餐记录',
    quote: '过一段时间再往前翻，记住的不只是那顿饭，还有当时的那一天。',
    signature: '这一餐 · 认真吃好每一顿饭',
    saveButton: '保存小票长图',
  },
  polaroid: {
    modalTitle: '制成相纸',
    signature: '这一餐',
    saveButton: '保存相纸',
  },
};
