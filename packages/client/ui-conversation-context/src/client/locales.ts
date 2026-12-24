/** Localized labels for read-only conversation context. */
export const zh = {
  'conversation.title': '当前会话',
  'conversation.untitled': '未命名会话',
  'conversation.empty': '暂无消息',
  'conversation.workspace': '工作区',
  'conversation.updated': '最近活动',
  'panels.backToChat': '返回对话',
  'placeholder.reserved': '输入消息',
  'input.draft': '草稿',
}

/** The same labels are available in every supported language. */
export type ContextKey = keyof typeof zh

/** English labels. */
export const en = {
  'conversation.title': 'Current conversation',
  'conversation.untitled': 'Untitled conversation',
  'conversation.empty': 'No messages yet',
  'conversation.workspace': 'Workspace',
  'conversation.updated': 'Last activity',
  'panels.backToChat': 'Back to chat',
  'placeholder.reserved': 'Enter a message',
  'input.draft': 'Draft',
} satisfies Record<ContextKey, string>

/** Japanese labels. */
export const ja = {
  'conversation.title': '現在の会話',
  'conversation.untitled': '無題の会話',
  'conversation.empty': 'メッセージはまだありません',
  'conversation.workspace': 'ワークスペース',
  'conversation.updated': '最終アクティビティ',
  'panels.backToChat': 'チャットに戻る',
  'placeholder.reserved': 'メッセージを入力',
  'input.draft': '下書き',
} satisfies Record<ContextKey, string>

/** Spanish labels. */
export const es = {
  'conversation.title': 'Conversación actual',
  'conversation.untitled': 'Conversación sin título',
  'conversation.empty': 'Aún no hay mensajes',
  'conversation.workspace': 'Espacio de trabajo',
  'conversation.updated': 'Última actividad',
  'panels.backToChat': 'Volver al chat',
  'placeholder.reserved': 'Escribe un mensaje',
  'input.draft': 'Borrador',
} satisfies Record<ContextKey, string>

/** French labels. */
export const fr = {
  'conversation.title': 'Conversation actuelle',
  'conversation.untitled': 'Conversation sans titre',
  'conversation.empty': 'Aucun message pour le moment',
  'conversation.workspace': 'Espace de travail',
  'conversation.updated': 'Dernière activité',
  'panels.backToChat': 'Retour à la discussion',
  'placeholder.reserved': 'Écrivez un message',
  'input.draft': 'Brouillon',
} satisfies Record<ContextKey, string>

/** German labels. */
export const de = {
  'conversation.title': 'Aktuelle Unterhaltung',
  'conversation.untitled': 'Unbenannte Unterhaltung',
  'conversation.empty': 'Noch keine Nachrichten',
  'conversation.workspace': 'Arbeitsbereich',
  'conversation.updated': 'Letzte Aktivität',
  'panels.backToChat': 'Zurück zum Chat',
  'placeholder.reserved': 'Nachricht eingeben',
  'input.draft': 'Entwurf',
} satisfies Record<ContextKey, string>

/** Russian labels. */
export const ru = {
  'conversation.title': 'Текущий чат',
  'conversation.untitled': 'Чат без названия',
  'conversation.empty': 'Пока нет сообщений',
  'conversation.workspace': 'Рабочая область',
  'conversation.updated': 'Последняя активность',
  'panels.backToChat': 'Вернуться в чат',
  'placeholder.reserved': 'Введите сообщение',
  'input.draft': 'Черновик',
} satisfies Record<ContextKey, string>

/** Portuguese labels. */
export const pt = {
  'conversation.title': 'Conversa atual',
  'conversation.untitled': 'Conversa sem título',
  'conversation.empty': 'Ainda não há mensagens',
  'conversation.workspace': 'Espaço de trabalho',
  'conversation.updated': 'Última atividade',
  'panels.backToChat': 'Voltar à conversa',
  'placeholder.reserved': 'Digite uma mensagem',
  'input.draft': 'Rascunho',
} satisfies Record<ContextKey, string>
