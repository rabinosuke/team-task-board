import TicketListPage from "../ticket-list-page";

export default function CompletedPage({ params }: { params: Promise<{ teamId: string }> }) {
  return <TicketListPage params={params} source="completed" />;
}
