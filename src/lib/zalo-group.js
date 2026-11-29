export const ZALO_GROUP_TEXT_LIMIT = 2000;

export function isZaloGroupId(chatId) {
  return typeof chatId === 'string' && chatId.length > 0 && chatId.length <= 256 && chatId.trim() === chatId;
}
