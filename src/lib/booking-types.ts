export type BookingRequest = {
  packageId: string;
  packageName: string;
  durationMinutes: number;
  priceLKR: number;
  /** ISO UTC instant of the session start. */
  startISO: string;
  timezone: string;
  student: {
    name: string;
    email: string;
    phone: string;
    country: string;
    subject: string;
    notes?: string;
  };
  payment: {
    orderId: string;
    paymentId: string;
    status: "PAID" | "FREE" | "DEMO";
  };
};

export type BookingResult = {
  reference: string;
  startISO: string;
  endISO: string;
  timezone: string;
  /** Empty when no real event was created, never a placeholder after a payment. */
  meetingLink: string;
  /**
   * "google"  a real event exists.
   * "demo"    no credentials configured, nothing was written anywhere.
   * "failed"  credentials are configured but the write threw. The payment has
   *           already been captured, so this is the case the student must be
   *           told about honestly rather than shown a link that will not work.
   */
  calendarMode: "google" | "demo" | "failed";
  calendarError?: string;
  /** PayHere order id, echoed back so the student can quote it in support. */
  paymentRef?: string;
  googleCalendarUrl: string;
  ics: string;
};
