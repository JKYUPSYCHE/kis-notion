// Notion ids (page, data source, block, user). ids.js is git-ignored; ids.example.js holds placeholders.
export const SUMMARY_PAGE = '00000000-0000-0000-0000-000000000001';
export const DASH_BLOCK = '00000000-0000-0000-0000-000000000002'; // Invest Overview callout
export const HOLD_DS = '00000000-0000-0000-0000-000000000003'; // worker-managed copy of the plan + KIS state (target weights are copied from PORT_DS)
export const PORT_DS = '00000000-0000-0000-0000-000000000004'; // 포트폴리오: the only table the user edits (목표 종목 + 목표 비중)
export const DAILY_DS = '00000000-0000-0000-0000-000000000005';
export const CMP_DS = '00000000-0000-0000-0000-000000000006';
export const ASSET_DS = '00000000-0000-0000-0000-000000000007';
export const MONTH_DS = '00000000-0000-0000-0000-000000000008'; // 월별 기록: 3 rows per month (월간 TWR / 순납입액 / 투자 손익)
export const INVEST_PAGE = '00000000-0000-0000-0000-000000000009';
export const NOTIFY_USER = '00000000-0000-0000-0000-000000000010';
// Accounts (ISA, 연금저축, IRP) are not configured in this file: they carry keys and account numbers. They live in account.csv at the project root (README > 계좌 파일).
// New Notion columns to create first: PORT_DS "포함 종목코드" (text), HOLD_DS "계좌" (text).
