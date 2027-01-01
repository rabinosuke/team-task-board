// 画面ごとに連続空白が詰まったり、名前の書字方向が周囲に影響したりしないようにする。
export function TeamName({ name }: { name: string }) {
  return <bdi className="whitespace-pre-wrap wrap-anywhere">{name}</bdi>;
}
