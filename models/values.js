// 여러 모델이 함께 쓰는 값 검사
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isUuid = (v) => UUID.test(v);
// 기기 시계가 앞서 있어도 1분 넘게 미래인 시각은 받지 않는다.
export const time = (v) => (Number.isSafeInteger(v) && v > 0 ? Math.min(v, Date.now() + 60000) : Date.now());
