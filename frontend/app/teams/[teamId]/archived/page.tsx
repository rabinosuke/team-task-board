import TicketListPage from "../ticket-list-page";

export default function ArchivedPage({ params }: { params: Promise<{ teamId: string }> }) {
  return <TicketListPage params={params} source="archived" />;
}
