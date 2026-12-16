// The Platform Console is its own app now (apps/console). Until it runs on its own address, the website shows the
// same screens here; once NEXT_PUBLIC_ADMIN_URL is set, middleware.ts forwards /console there instead.
export { default } from '@ubos/console/screens/ConsoleHome';
