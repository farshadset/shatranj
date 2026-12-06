import { ClassroomPage } from '@/components/classroom/classroom-page'

export const metadata = {
  title: 'کلاس درس | چیلی‌چس',
  description: 'کلاس شطرنج آنلاین با تخته مشترک، تحلیل زنده و تماس صوتی و تصویری.',
}

export default function ClassroomRoute({
  searchParams,
}: {
  searchParams: { room?: string }
}) {
  return <ClassroomPage roomId={(searchParams.room ?? '').trim().toLowerCase()} />
}
