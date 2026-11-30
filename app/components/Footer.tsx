import Link from "next/link";
import { FaInstagram, FaWhatsapp } from "react-icons/fa";
import { REAL_SITE_URL } from "@/lib/site";

const Footer = () => {
  return (
    <footer className="focus-ring-on-dark bottom-0 w-full bg-inverse text-inverse-foreground p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="flex flex-wrap justify-around items-center gap-y-3">
        <span>© {new Date().getFullYear()} El Solar</span>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-3">
          {/* This app is a portfolio demo; the guesthouse's own site is
              where real stays are booked. */}
          <a
            href={REAL_SITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm underline underline-offset-4 hover:text-gray-300 transition-colors"
          >
            Visit the real El Solar - elsolarcol.com
            <span className="sr-only"> (opens in a new tab)</span>
          </a>

          <Link
            href="/tools/marketing"
            className="text-sm underline underline-offset-4 hover:text-gray-300 transition-colors"
          >
            Marketing copy generator
          </Link>

          <div className="flex items-center gap-4">
            <a
              href="https://instagram.com/elsolarcol"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Follow us on Instagram"
              className="hover:text-gray-300 transition-colors"
            >
              <FaInstagram size={20} />
            </a>

            <a
              href="https://wa.me"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Contact us on WhatsApp"
              className="hover:text-gray-300 transition-colors"
            >
              <FaWhatsapp size={20} />
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
