// 完了日時・添付日時・変更履歴の日時は、端末の設定にかかわらず日本時間でそろえる。
const dateFormat = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short",
});

export default function TicketTime({ value }: { value: string }) {
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;
}
