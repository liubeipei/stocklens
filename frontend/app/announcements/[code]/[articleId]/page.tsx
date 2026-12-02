import AnnouncementDetail from '@/components/stock/AnnouncementDetail';

export default async function Page({ params }: { params: Promise<{ code: string; articleId: string }> }) {
  const { code, articleId } = await params;
  return <AnnouncementDetail code={code} articleId={articleId}/>;
}
