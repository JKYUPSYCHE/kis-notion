// Webhook paths the Notion buttons call (index.js routes on them, setup.js prints them). Values are part of the deployed contract.
export const ROUTES = { preview: '/order/preview', rebal: '/rebal/preview', execute: '/order/execute', market: '/order/execute-market', refresh: '/' };
// The order-preview card callout: findCallout (index.js) finds it by this text; setup.js uses it to make sure it never takes this callout for the Overview one.
export const ORDER_CARD = /^(주문 미리보기|리밸런싱 (미리보기|\d단계))/;
