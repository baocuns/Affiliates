This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://github.com/vercel/next.js/tree/canary/packages/create-next-app).

## Bot Zalo và Supabase

- Đặt `GEMINI_API_KEY` trong `.env.local` và trong biến môi trường server khi triển khai. Đặt `ZALO_WEBHOOK_SECRET` trùng với secret đã cấu hình cho webhook Zalo để bật trợ lý Gemini 4 Hydrogen. Bot dùng hướng dẫn soạn sẵn nếu thiếu cấu hình hoặc Gemini tạm thời không phản hồi.
- Nếu Vercel ghi `[Gemini] HTTP 429`, xem `limits` và `retryAfterMs` trong log rồi đối chiếu với [hạn mức Gemini 4 Hydrogen của project chứa API key](https://aistudio.google.com/rate-limit).
- Với cơ sở dữ liệu mới, chạy `docs/supabase_migration.sql` ở cấp dự án. Với cơ sở dữ liệu đã khởi tạo, áp dụng [migration bổ sung cột Zalo và thuế hoa hồng](supabase/migrations/20261129000000_add_zalo_and_commission_tax_columns.sql) trong SQL Editor của Supabase.
- Để dùng **Admin → Gửi tin Zalo**, áp dụng [migration nhóm và lịch sử gửi](supabase/migrations/20261129000001_add_zalo_group_messaging.sql) rồi triển khai ứng dụng. Trong một nhóm đã có bot, `@` chọn tên bot và gửi `kiểm tra nhóm`. Sau đó tải lại trang quản trị để chọn nhóm và gửi tin.
- Khi log hiện `PGRST205`, kiểm tra `public.zalo_groups` và `public.zalo_group_messages` trong đúng project của `NEXT_PUBLIC_SUPABASE_URL`. Nếu thiếu bảng, áp dụng migration nhóm. Nếu cả hai bảng đã có, làm mới [schema cache của PostgREST](https://supabase.com/kb/troubleshooting/refresh-postgrest-schema).
- Đặt `ZALO_WEBHOOK_DEBUG=true` ở môi trường server để log thêm cấu trúc payload, timestamp và độ dài nội dung sau khi xác thực webhook. Log thường ghi ID yêu cầu, loại sự kiện, ID tin nhắn, ID nhóm và kết quả gửi. Nội dung tin, email, OTP và token được giữ ngoài log.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.js`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
