import type { Metadata } from 'next';
import ConsoleLogin from '../../screens/ConsoleLogin';

export const metadata: Metadata = { title: 'Sign in' };

export default function Page() { return <ConsoleLogin />; }
