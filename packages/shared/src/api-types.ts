import type { Reason } from './reasons';

/** 契約 C1・C2 の要求と結果の型（U1 が受け持つ分）。 */

export type Role = 'admin' | 'child';

export type FriendStatus = 'friend' | 'blocked';

export interface MeFamily {
  familyId: string;
  name: string;
  role: Role;
  notificationGroupRegistered?: boolean;
}

/** GET /v1/me */
export interface Me {
  userId: string;
  displayName: string;
  family: MeFamily | null;
}

/** POST /v1/sessions */
export interface CreateSessionRequest {
  idToken: string;
}

export interface CreateSessionResponse {
  sessionToken: string;
  /** UTC の ISO 8601 */
  expiresAt: string;
}

/** POST /v1/families（本文。ヘッダー Idempotency-Key は必須） */
export interface CreateFamilyRequest {
  name: string;
}

export interface Family {
  familyId: string;
  name: string;
  adminUserId: string;
}

/** 201 の本文。GET /v1/me の family と同じ形（役割は作った人なので常に admin） */
export type CreateFamilyResponse = MeFamily;

/** GET /v1/family/members の 1 件（LINE のユーザー ID は含めない。U2） */
export interface Member {
  userId: string;
  displayName: string;
  role: Role;
}

/** POST /v1/family/invitations、GET /v1/family/invitation（U2）。expiresAt は UTC の ISO 8601 */
export interface InvitationView {
  url: string;
  expiresAt: string;
}

/** GET /v1/invitations/:token（U2） */
export interface InvitationPreview {
  familyName: string;
  expiresAt: string;
}

export interface MonthlySummarySettings {
  enabled: boolean;
}

export const DEFAULT_NFC_DAY_CUTOFF_HOUR = 7;
export const MIN_NFC_DAY_CUTOFF_HOUR = 0;
export const MAX_NFC_DAY_CUTOFF_HOUR = 23;

export interface NfcSettings {
  dayCutoffHour: number;
}

/** GET /v1/family/notification-group（U3）。グループ ID は含めない。registeredAt は UTC の ISO 8601。お知らせ先がないときの本文は null */
export interface NotificationGroupView {
  groupName: string | null;
  registeredAt: string;
}

/** お手伝いの種類（U4。entities.md の ChoreType）。家族の ID は返さない。日時は UTC の ISO 8601。説明がなければ description はない */
export interface ChoreType {
  /** 省略された既存データは通常用。用途は登録後に変更しない。 */
  purpose?: 'regular' | 'adhoc';
  choreTypeId: string;
  name: string;
  unitPrice: number;
  description?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

/** POST・PUT /v1/chore-types の本文（U4）。active は含めない */
export interface ChoreTypeInput {
  purpose?: 'regular' | 'adhoc';
  name: string;
  unitPrice: number;
  description?: string;
}

/** PATCH /v1/chore-types/:choreTypeId の本文（U4） */
export interface SetChoreTypeActiveRequest {
  active: boolean;
}

export interface SaveChoreTypeOrderRequest {
  purpose: NonNullable<ChoreType['purpose']>;
  active: boolean;
  choreTypeIds: string[];
}

/** 担当の状態（未・済・×） */
export type DutyStatus = 'todo' | 'done' | 'skipped';

/** 担当の出どころ（割り当てから作った・管理者が変えた・引き受けた。U5） */
export type DutyOrigin = 'rule' | 'manual' | 'swap';

/**
 * 日ごとの担当（U5。契約 C1 の Duty）。date は日本時間の日付、recordedAt は UTC の ISO 8601。
 * 記録がなければ recordedAt・recordedBy・recordedByName・unitPrice は null。
 * version は担当が変わるたびに増える（U6〜U8 が条件に使う）。
 */
export interface Duty {
  /** 月割り当ての再生成では変更しない単発依頼。originとは独立して保持する。 */
  adhoc?: boolean;
  dutyId: string;
  date: string;
  choreTypeId: string;
  choreName: string;
  childUserId: string;
  status: DutyStatus;
  origin: DutyOrigin;
  version: number;
  recordedAt: string | null;
  recordedBy: string | null;
  recordedByName: string | null;
  unitPrice: number | null;
}

/** MonthCalendar.children の 1 件（その家族の子供） */
export interface CalendarChild {
  userId: string;
  displayName: string;
}

/** MonthCalendar.choreTypes の 1 件（担当に出てくる種類。「使わない」も含む） */
export interface CalendarChoreType {
  choreTypeId: string;
  name: string;
  active: boolean;
}

/**
 * GET /v1/months/:month/calendar、PUT の 200（U5）。today は裏側の日本時間の今日。
 * hasAssignment は割り当ての記録が保存されているか（行が 0 行でも true）。
 */
export interface MonthCalendar {
  month: string;
  confirmed: boolean;
  hasAssignment: boolean;
  today: string;
  duties: Duty[];
  children: CalendarChild[];
  choreTypes: CalendarChoreType[];
}

/** 割り当ての 1 行（種類ごとの子供と曜日。曜日は 0=日曜〜6=土曜） */
export interface AssignmentRule {
  choreTypeId: string;
  childUserId: string;
  weekdays: number[];
}

/** GET /v1/months/:month/assignment（U5） */
export interface AssignmentView {
  month: string;
  rules: AssignmentRule[];
  exists: boolean;
  perfectCompletionBonuses?: Record<string, number>;
}

/** PUT /v1/months/:month/assignment の本文（U5）。confirmedChangesHash は上書きの確かめの印（64 文字の 16 進数） */
export interface SaveAssignmentRequest {
  rules: AssignmentRule[];
  confirmedChangesHash?: string;
  perfectCompletionBonuses?: Record<string, number>;
}

/** PATCH /v1/duties/:dutyId の本文（U5） */
export interface ChangeDutyChildRequest {
  childUserId: string;
}

/** 選べる担当（status=todo）。LINE と完了画面のボタンに使う（dutyId・種類の名前・見せた時点の version） */
export interface SelectableDuty {
  dutyId: string;
  choreTypeId: string;
  choreName: string;
  adhoc?: boolean;
  version: number;
}

/** 選べない担当（done・skipped）。状態の文字を添えて見せるだけ */
export interface NotSelectableDuty {
  choreName: string;
  adhoc?: boolean;
  status: 'done' | 'skipped';
  /** status=done のときだけ。日本時間の HH:mm */
  recordedTime?: string;
}

/** 今日の担当の一覧（LINE と GET /v1/duties/today で共用） */
export interface TodayRecordableList {
  date?: string;
  selectable: SelectableDuty[];
  notSelectable: NotSelectableDuty[];
}

/** POST /v1/duties/:dutyId/record の本文（U6）。見せた時点の担当の version だけを送る */
export interface RecordDutyRequest {
  version: number;
}

/** POST /v1/duties/:dutyId/record の 200 の本文（U6）。記録後の担当（U5 の Duty をそのまま使う） */
export type RecordDutyResponse = Duty;

/**
 * 状態を変える操作（U7。C8 changeDutyStatus の action）。FR6.1 の表の 4 つだけ。
 * cancel=取り消す（済→未）、markDone=済にする（未→済・×→済）、
 * markSkipped=やらなかったにする（未→×・済→×）、unmarkSkipped=やらなかったを外す（×→未）。
 */
export type StatusChangeAction = 'cancel' | 'markDone' | 'markSkipped' | 'unmarkSkipped';

/** POST /v1/duties/:dutyId/status の本文（U7）。見せた時点の version を一緒に送る */
export interface StatusChangeRequest {
  action: StatusChangeAction;
  version: number;
}

/** POST /v1/duties/:dutyId/status の 200 の本文（U7）。更新後の担当（U5 の Duty をそのまま使う） */
export type StatusChangeResponse = Duty;

/**
 * 状態を変える前の確認の中身（U7。entities.md の StatusChangePreview。保存しない）。
 * 画面が操作の前に出す 1 行の変化と、必要な注意。
 */
export interface StatusChangePreview {
  /** 担当の日付（YYYY-MM-DD） */
  date: string;
  /** お手伝いの名前 */
  choreName: string;
  /** 担当の子供の表示名 */
  childName: string;
  fromStatus: DutyStatus;
  toStatus: DutyStatus;
  /**
   * 添える注意。cancel・済→× では「お小遣いの回数から外れます」、
   * markDone では「{単価} 円で数えます」、それ以外は null。
   */
  countNote: string | null;
}

/** 月の確定・取り消しの前の確認の中身（U7。entities.md の MonthConfirmPreview。保存しない）。 */
export interface MonthConfirmPreview {
  /** 対象の月（YYYY-MM） */
  month: string;
  action: 'confirm' | 'unconfirm';
  /** confirm のときだけ、残っている「未」の担当の件数（1 件以上で注意を添える） */
  todoCount?: number;
}

/**
 * 409 OVERWRITE_CONFIRMATION_REQUIRED の details.changes の 1 件（U5）。
 * 作り直したあとにその日のその種類の担当がなければ toChildUserId は null（画面は「なし」と出す）。
 */
export interface OverwriteChange {
  date: string;
  choreTypeId: string;
  fromChildUserId: string;
  toChildUserId: string | null;
}

/** 422 ASSIGNMENT_OVERLAP の details.overlaps の 1 件（U5）。weekday は 0=日曜〜6=土曜 */
export interface OverlapItem {
  date: string;
  weekday: number;
  choreTypeId: string;
  childUserIds: string[];
}

/** 割り当ての入力の上限（NFR4.46）: 行は 200 まで、種類は 90 まで */
export const ASSIGNMENT_MAX_RULES = 200;
export const ASSIGNMENT_MAX_CHORE_TYPES = 90;
export const PERFECT_COMPLETION_BONUS_MIN = 0;
export const PERFECT_COMPLETION_BONUS_MAX = Number.MAX_SAFE_INTEGER;

/** 画面用 API の失敗の形 */
export interface ApiError {
  error: {
    reason: Reason;
    details?: Record<string, unknown>;
  };
}

export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

/** 家族の名前の長さ（前後の空白を除いて 1〜20 文字。BR1.9） */
export const FAMILY_NAME_MIN_LENGTH = 1;
export const FAMILY_NAME_MAX_LENGTH = 20;

/** 種類の名前（1〜20 文字）と説明（100 文字まで）の長さ。コードポイントで数える（BR5.2、BR5.6） */
export const CHORE_TYPE_NAME_MIN_LENGTH = 1;
export const CHORE_TYPE_NAME_MAX_LENGTH = 20;
export const CHORE_TYPE_DESCRIPTION_MAX_LENGTH = 100;

/**
 * お小遣いの内訳の 1 行（U9。種類ごと・単価ごと）。額は「済」の担当に書き写された単価 × 回数で、
 * 種類の今の単価は使わない（BR10.2、BR10.4）。
 */
export interface AllowanceChoreLine {
  choreTypeId: string;
  choreName: string;
  unitPrice: number;
  count: number;
  amount: number;
}

/** 加算・減額の 1 行（U9 は常に空。U11 が中身を足す。BR10.7） */
export interface AllowanceAdjustmentLine {
  adjustmentId: string;
  amount: number;
  reason: string;
}

/** 子供 1 人・1 か月分のお小遣いの答え（C9 getAllowances の戻りの 1 件。保存しない。BR10.5） */
export interface Allowance {
  childUserId: string;
  displayName: string;
  /** 今も家族にいる子供か（抜けた子供の「済」がある月は false で出る。BR10.6） */
  current: boolean;
  month: string;
  lines: AllowanceChoreLine[];
  adjustments: AllowanceAdjustmentLine[];
  perfectCompletionBonus?: number;
  perfectCompletionBonusTarget?: number;
  /** 内訳の和 + 加算・減額の和 + 完全達成ボーナス。0 円を下回ってもそのまま出す */
  total: number;
}

/** 金額とは別に数える。合計は本人の済・×・未と、ほかの子に代わってもらった回数の和。 */
export interface AllowanceProgress {
  done: number;
  skipped: number;
  todo: number;
  swappedOut: number;
}

/**
 * GET /months/{month}/allowances の応答（画面 S5 用）。
 * 契約の `Allowance[]` を包んだ形で、作り手が承認した例外（docs/contract-changes-u9.md）。
 */
export interface AllowanceMonthView {
  month: string;
  confirmed: boolean;
  today: string;
  firstMonth: string;
  lastMonth: string;
  allowances: (Allowance & { progress: AllowanceProgress })[];
}

export const FAMILY_DELETION_CONFIRMATION = '確認しました';
