import FrameView from './FrameView';
import RegisterSW from '../../RegisterSW';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Bilderrahmen – Anzeige' };

export default function FramePage({ params }: { params: { id: string } }) {
  return (
    <>
      <RegisterSW />
      <FrameView id={Number(params.id)} />
    </>
  );
}
