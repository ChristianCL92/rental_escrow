"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Calendar } from "./ui/calendar";
import { Button } from "./ui/button";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { DateRange } from "react-day-picker";
import {
  addDays,
  differenceInDays,
  eachDayOfInterval,
  format,
  min as earliest,
  parseISO,
  startOfDay,
} from "date-fns";
import { CalendarX2, Loader2, Wallet } from "lucide-react";
import useRentalProgram, { SignedPayment } from "@/hooks/useRentalProgram";
import useBookingAPI, { SignedHold, toStay } from "@/hooks/useBookingAPI";
import {
  ActiveBookingError,
  BookingStage,
  DatesTakenError,
  describeBookingError,
  describeExpiredPayment,
  errorDetail,
  FriendlyError,
  MessageSigningUnsupportedError,
} from "@/lib/booking/errors";
import {
  DEMO_MAX_DAYS_AHEAD,
  DEMO_MAX_NIGHTS,
  demoStayError,
  lastBookableDay,
  lastDemoCheckInDay,
  MAX_NIGHTS,
} from "@/lib/booking/limits";
import { escrowCheckInTime, formatDeadline } from "@/lib/booking/escrow";
import { PaymentOutcome } from "@/lib/booking/settle";
import { nightsLabel } from "@/lib/booking/stay-summary";
import { formatUsdc } from "@/lib/money";
import PricePerNight from "./PricePerNight";
import NetworkBadge from "./NetworkBadge";
import PaymentExplainer from "./booking/PaymentExplainer";
import BookingProgress, {
  ProgressStep,
  stepAnnouncement,
} from "./booking/BookingProgress";
import BookingErrorAlert from "./booking/BookingErrorAlert";
import BookingConfirmation, {
  ConfirmedBooking,
} from "./booking/BookingConfirmation";
import ErrorDetails from "./booking/ErrorDetails";
import WalletHelp from "./wallet/WalletHelp";
import PhoneBookingBar from "./booking/PhoneBookingBar";
import useMediaQuery, { MD_UP } from "@/hooks/useMediaQuery";
import { useDemoWallet } from "./demo-wallet/DemoWalletProvider";
import TryDemoWalletButton from "./demo-wallet/TryDemoWalletButton";

interface BookingProps {
  pricePerNight: number;
  apartmentId: number;
}

/** Smooth scrolling, unless the guest asked their device for less motion. */
const scrollBehavior = (): ScrollBehavior =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "auto"
    : "smooth";

interface BookedDateRange {
  check_in_date: string;
  check_out_date: string;
}

const BookingCard = ({ pricePerNight, apartmentId }: BookingProps) => {
  const { connected, connecting, signMessage } = useWallet();
  const { enabled: demoOffered, isDemo, setup: demoSetup } = useDemoWallet();
  const { setVisible } = useWalletModal();
  const queryClient = useQueryClient();
  const [dateRange, setDateRange] = useState<DateRange | undefined>();
  const [step, setStep] = useState<ProgressStep | null>(null);
  const [bookingError, setBookingError] = useState<FriendlyError | null>(null);
  const [confirmed, setConfirmed] = useState<ConfirmedBooking | null>(null);
  // Set when the guest books from the phone bar, far from this card, so
  // the progress, error or confirmation is scrolled into view as it shows.
  const [revealOutcome, setRevealOutcome] = useState(false);
  const calendarRef = useRef<HTMLDivElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  // Two months side by side from tablets up; phones get one at a time. The
  // server renders two, and phones switch before the card scrolls into view.
  const wide = useMediaQuery(MD_UP, true);
  const {
    createEscrow,
    OWNER_ADDRESS,
    USDC_MINT,
    createEscrowTokenAccount,
    hasActiveBooking,
    settleSignedPayment,
  } = useRentalProgram();
  const {
    checkDatesAvailable,
    signReserve,
    createPending,
    confirmBooking,
    rollbackBooking,
    datesBooked,
  } = useBookingAPI();
  // The server refuses stays reaching past this day, so the calendar does
  // not offer them.
  const [openedAt] = useState(() => Date.now());
  const lastDay = parseISO(lastBookableDay(openedAt));
  // Demo wallets book shorter, nearer stays; the server checks the same.
  const lastDemoDay = earliest([
    lastDay,
    addDays(parseISO(lastDemoCheckInDay(openedAt)), DEMO_MAX_NIGHTS),
  ]);
  const calendarEnd = isDemo ? lastDemoDay : lastDay;

  const bookedDatesKey = ["booked-dates", apartmentId];
  const bookedDatesQuery = useQuery<{ bookings: BookedDateRange[] }>({
    queryKey: bookedDatesKey,
    queryFn: () => datesBooked(apartmentId),
    retry: 1,
  });

  const disabledDates = useMemo(
    () =>
      (bookedDatesQuery.data?.bookings ?? []).flatMap((booking) =>
        eachDayOfInterval({
          start: new Date(booking.check_in_date),
          end: new Date(booking.check_out_date),
        }).slice(0, -1),
      ),
    [bookedDatesQuery.data],
  );

  const { checkIn, checkOut, nights, totalPrice } = useMemo(() => {
    if (!dateRange?.from || !dateRange?.to) {
      return { checkIn: null, checkOut: null, nights: 0, totalPrice: 0 };
    }
    const nights = differenceInDays(dateRange.to, dateRange.from);

    return {
      nights,
      checkIn: dateRange.from,
      checkOut: dateRange.to,
      totalPrice: nights * pricePerNight,
    };
  }, [dateRange, pricePerNight]);

  const deadline =
    checkIn && nights > 0 ? formatDeadline(escrowCheckInTime(checkIn)) : null;
  const demoLimit =
    isDemo && checkIn && checkOut && nights > 0
      ? demoStayError(
          toStay({ apartmentId, checkInDate: checkIn, checkOutDate: checkOut }),
          openedAt,
        )
      : null;
  const busy = step !== null && step !== "confirmed";
  const demoPreparing = isDemo && demoSetup.phase === "funding";
  const bookDisabled = connected
    ? nights === 0 || busy || !!demoLimit || demoPreparing
    : connecting;

  useEffect(() => {
    if (!revealOutcome || !(step || bookingError || confirmed)) return;
    outcomeRef.current?.scrollIntoView({
      block: "nearest",
      behavior: scrollBehavior(),
    });
  }, [revealOutcome, step, bookingError, confirmed]);

  const showCalendar = () => {
    const calendar = calendarRef.current;
    if (!calendar) return;
    calendar.focus({ preventScroll: true });
    calendar.scrollIntoView({ block: "start", behavior: scrollBehavior() });
  };

  const refreshBookedDates = () =>
    queryClient.invalidateQueries({ queryKey: bookedDatesKey });

  const handleBooking = async () => {
    if (!connected) {
      setVisible(true);
      return;
    }
    if (!checkIn || !checkOut || !deadline) return;

    setBookingError(null);
    setConfirmed(null);

    let stage: BookingStage = "signing";
    let hold: SignedHold | null = null;
    let txSignature: string | null = null;
    let signedPayment: SignedPayment | null = null;
    setStep("signing");

    try {
      if (!signMessage) {
        throw new MessageSigningUnsupportedError();
      }
      const stay = toStay({
        apartmentId,
        checkInDate: checkIn,
        checkOutDate: checkOut,
      });

      if (await hasActiveBooking(apartmentId)) {
        throw new ActiveBookingError();
      }

      const { available } = await checkDatesAvailable({
        apartmentId,
        checkInDate: checkIn,
        checkOutDate: checkOut,
      });
      if (!available) {
        throw new DatesTakenError();
      }

      const auth = await signReserve(stay);

      stage = "reserving";
      setStep("reserving");
      hold = await createPending(stay, auth);

      stage = "account";
      setStep("account");
      await createEscrowTokenAccount(apartmentId);

      stage = "payment";
      setStep("payment");
      txSignature = await createEscrow({
        apartmentId: apartmentId,
        amount: totalPrice,
        checkInDate: checkIn,
        ownerAddress: OWNER_ADDRESS,
        usdcMint: USDC_MINT,
        onSigned: (payment) => {
          signedPayment = payment;
        },
      });
    } catch (error) {
      console.error("booking failed at stage", stage, error);
      let friendly = describeBookingError(error, {
        stage,
        totalUsdc: totalPrice,
        demoWallet: isDemo,
      });
      const payment = signedPayment as SignedPayment | null;
      if (friendly.paymentMayHaveLanded) {
        let outcome: PaymentOutcome = "expired";
        if (payment) {
          setStep("confirming");
          outcome = await settleSignedPayment(apartmentId, payment);
        }
        if (outcome === "landed") {
          txSignature = payment!.signature;
        } else if (outcome === "expired") {
          friendly = describeExpiredPayment(friendly.detail);
        }
      }
      if (!txSignature) {
        setBookingError(friendly);
        setStep(null);
        if (hold && !friendly.paymentMayHaveLanded) {
          try {
            await rollbackBooking(hold);
          } catch (rollbackError) {
            console.error(
              "failed to release the pending booking",
              rollbackError,
            );
          }
        }
        if (friendly.action === "pick-dates") {
          void refreshBookedDates();
        }
        return;
      }
    }
    if (!txSignature) return;

    // The USDC is in escrow from here on, so the guest's booking stands even
    // if recording the signature fails: the server keeps a hold whose escrow
    // is on chain, and My Bookings reads the escrow from the chain.
    if (hold) {
      try {
        await confirmBooking(hold, txSignature);
      } catch (recordError) {
        console.error(
          "escrow funded but booking record not updated",
          recordError,
        );
      }
    }

    setConfirmed({
      checkIn,
      checkOut,
      nights,
      totalUsdc: totalPrice,
      deadline,
      txSignature,
    });
    setStep("confirmed");
    setDateRange(undefined);
    void refreshBookedDates();
  };

  const announcement = confirmed
    ? `Booking confirmed. ${formatUsdc(confirmed.totalUsdc)} is held in escrow until check-in.`
    : step
      ? stepAnnouncement(step, isDemo)
      : "";

  const buttonContent = !connected ? (
    connecting ? (
      "Connecting wallet..."
    ) : (
      <>
        <Wallet aria-hidden="true" />
        Connect wallet to pay
      </>
    )
  ) : busy ? (
    <>
      <Loader2 aria-hidden="true" className="animate-spin" />
      Booking in progress...
    </>
  ) : nights === 0 ? (
    "Select dates"
  ) : (
    `Book for ${formatUsdc(totalPrice)}`
  );

  return (
    <div
      className="rounded-md border bg-card p-4 shadow-lg sm:p-6"
      data-testid="booking-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="text-xl font-semibold">Book your stay</h2>
        <NetworkBadge />
      </div>
      <PricePerNight
        amount={pricePerNight}
        className="mt-2"
        amountClassName="text-2xl"
      />
      {bookedDatesQuery.isError && (
        <Alert
          variant="warning"
          role="status"
          className="mt-4"
          data-testid="booked-dates-warning"
        >
          <CalendarX2 aria-hidden="true" />
          <AlertTitle className="line-clamp-none font-semibold">
            Some taken nights may not be shown
          </AlertTitle>
          <AlertDescription>
            <p>
              We couldn&apos;t load which nights are already booked, so the
              calendar may let you pick a taken night. We check your dates again
              before you pay.
            </p>
            <button
              type="button"
              onClick={() => void bookedDatesQuery.refetch()}
              disabled={bookedDatesQuery.isFetching}
              className="cursor-pointer font-semibold underline underline-offset-2 hover:decoration-2 disabled:cursor-wait disabled:opacity-70"
            >
              {bookedDatesQuery.isFetching ? "Trying again..." : "Try again"}
            </button>
            <ErrorDetails detail={errorDetail(bookedDatesQuery.error)} />
          </AlertDescription>
        </Alert>
      )}
      <div
        ref={calendarRef}
        tabIndex={-1}
        role="group"
        aria-label="Choose your dates"
        className="mt-4 flex scroll-mt-28 justify-center rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
      >
        <Calendar
          mode="range"
          selected={dateRange}
          onSelect={setDateRange}
          numberOfMonths={wide ? 2 : 1}
          className="rounded-lg border"
          disabled={
            busy
              ? true
              : [
                  (date) => date < startOfDay(new Date()),
                  { after: calendarEnd },
                  ...disabledDates,
                ]
          }
          max={isDemo ? DEMO_MAX_NIGHTS : MAX_NIGHTS}
          startMonth={new Date()}
          endMonth={calendarEnd}
        />
      </div>
      {isDemo && (
        <p
          className="mt-3 text-sm text-muted-foreground"
          data-testid="demo-stay-limits"
        >
          Demo wallets can book up to {DEMO_MAX_NIGHTS} nights, checking in
          within the next {DEMO_MAX_DAYS_AHEAD} days.
        </p>
      )}
      {demoLimit && (
        <p role="alert" className="mt-2 text-sm font-medium text-destructive">
          {demoLimit} Pick other dates.
        </p>
      )}
      {nights > 0 && (
        <div className="mt-4 space-y-2 rounded-lg bg-muted p-4 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Check-in</span>
            <span className="font-medium">
              {format(checkIn!, "MMM d, yyyy")}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Check-out</span>
            <span className="font-medium">
              {format(checkOut!, "MMM d, yyyy")}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">
              {formatUsdc(pricePerNight)} × {nightsLabel(nights)}
            </span>
            <span className="font-medium">{formatUsdc(totalPrice)}</span>
          </div>
        </div>
      )}
      <div className="mt-4 border-t pt-4">
        <div className="flex items-center justify-between">
          <span className="font-semibold">Total</span>
          <span className="text-2xl font-bold">
            {nights > 0 ? formatUsdc(totalPrice) : "-- USDC"}
          </span>
        </div>
        <p
          className="mt-1 text-right text-xs text-muted-foreground"
          data-testid="fee-note"
        >
          <span className="block">Plus a small network fee, paid in SOL.</span>
          <span className="block">1 USDC ≈ 1 US dollar.</span>
        </p>
      </div>
      <PaymentExplainer deadline={deadline} />
      <div
        ref={outcomeRef}
        className="scroll-mt-28 scroll-mb-[calc(var(--phone-booking-bar-height)+env(safe-area-inset-bottom)+1rem)]"
      >
        {busy && step && (
          <BookingProgress
            step={step}
            totalUsdc={totalPrice}
            demoWallet={isDemo}
          />
        )}
        {bookingError && (
          <BookingErrorAlert
            className="mt-4"
            error={bookingError}
            onDismiss={() => setBookingError(null)}
          />
        )}
        {confirmed && (
          <BookingConfirmation
            booking={confirmed}
            onDismiss={() => {
              setConfirmed(null);
              setStep(null);
            }}
          />
        )}
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <Button
        className="mt-4 w-full cursor-pointer"
        size="lg"
        disabled={bookDisabled}
        onClick={() => {
          setRevealOutcome(false);
          void handleBooking();
        }}
      >
        {buttonContent}
      </Button>
      {!connected && demoOffered && (
        <div className="mt-3 text-center">
          <TryDemoWalletButton variant="outline" size="lg" className="w-full" />
          <p className="mt-2 text-xs text-muted-foreground">
            Free test money, nothing to install. Your browser creates the
            wallet.
          </p>
        </div>
      )}
      {!connected && <WalletHelp className="mt-3 text-center" />}
      <PhoneBookingBar
        pricePerNight={pricePerNight}
        stay={
          checkIn && checkOut && nights > 0
            ? { checkIn, checkOut, nights, totalUsdc: totalPrice }
            : null
        }
        onCheckDates={showCalendar}
        onBook={() => {
          setRevealOutcome(connected);
          void handleBooking();
        }}
        bookDisabled={bookDisabled}
        connected={connected}
        connecting={connecting}
        busy={busy}
      />
    </div>
  );
};

export default BookingCard;
