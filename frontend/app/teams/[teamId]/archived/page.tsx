import TeamScreen from "@/app/team-screen";

export default function ArchivedPage({ params }: { params: Promise<{ teamId: string }> }) {
  return <TeamScreen params={params} source="archived" />;
}
