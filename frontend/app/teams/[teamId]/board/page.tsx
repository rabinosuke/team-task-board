import TeamScreen from "@/app/team-screen";

export default function BoardPage({ params }: { params: Promise<{ teamId: string }> }) {
  return <TeamScreen params={params} source="board" />;
}
