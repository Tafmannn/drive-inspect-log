export class BookingConflict extends Error {
  constructor() {
    super("This booking has changed or is no longer available. Review the latest record before saving.");
    this.name = "BookingConflict";
  }
}
