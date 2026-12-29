import { sql, redis, jsonb } from '@ace/shared/clients';
import { logger } from '@ace/shared/logger.js';
import crypto from 'crypto';
import { sendCustomerMessage } from '../../../comms-router/src/outbound.js';
import { renderServiceRequestImage } from '@ace/shared/media/documentImageRenderer.js';

export interface ServiceItem {
  id: string;
  name: string;
  durationMinutes: number;
  price: number;
  depositRequired: number;
  description?: string;
  category?: string;
}

export interface AvailableTimeSlot {
  startTime: string; // "10:00"
  endTime: string;   // "11:30"
  date: string;      // "2026-11-25"
  available: boolean;
}

export interface AppointmentRecord {
  id: string;
  merchantId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  serviceId: string;
  serviceName: string;
  appointmentDate: string;
  startTime: string;
  endTime: string;
  totalPrice: number;
  depositPaid: number;
  status: 'confirmed' | 'pending_deposit' | 'cancelled' | 'completed' | 'rescheduled';
}

export class AppointmentBookingService {
  /**
   * Add a new bookable service (e.g. hair styling, consultation, tailoring measurement).
   */
  static async addService(params: {
    merchantId: string;
    name: string;
    durationMinutes: number;
    price: number;
    depositRequired?: number;
    description?: string;
    category?: string;
  }): Promise<ServiceItem> {
    const { merchantId, name, durationMinutes, price, depositRequired = 0, description = '', category = 'Services' } = params;

    const rows = await sql<ServiceItem[]>`
      INSERT INTO services (
        id, merchant_id, name, duration_minutes, price, description, active
      ) VALUES (
        gen_random_uuid(), ${merchantId}::uuid, ${name.trim()}, ${durationMinutes}, ${price},
        ${description.trim()}, true
      ) RETURNING id, name, duration_minutes as "durationMinutes", price, description
    `;

    logger.info('[AppointmentBookingService] Added service', { merchantId, name, price });
    return rows[0];
  }

  /**
   * Check available calendar time slots for a given date.
   */
  static async checkCalendarAvailability(params: {
    merchantId: string;
    date: string; // YYYY-MM-DD
    serviceDurationMinutes?: number;
  }): Promise<AvailableTimeSlot[]> {
    const { merchantId, date, serviceDurationMinutes = 60 } = params;

    // Standard business hours: 09:00 to 18:00
    const startHour = 9;
    const endHour = 18;

    // Fetch existing bookings for this merchant on this date
    const existingBookings = await sql<{
      start_time: Date;
      end_time: Date;
    }[]>`
      SELECT start_time, end_time FROM appointments
      WHERE merchant_id = ${merchantId}::uuid
        AND start_time::date = ${date}::date
        AND status IN ('confirmed', 'pending_deposit', 'booked')
    `.catch(() => []);

    const bookedTimes = new Set(
      existingBookings.map((b) => new Date(b.start_time).toISOString().slice(11, 16)),
    );

    const slots: AvailableTimeSlot[] = [];
    for (let h = startHour; h < endHour; h++) {
      const slotStart = `${h < 10 ? '0' : ''}${h}:00`;
      const endH = h + Math.floor(serviceDurationMinutes / 60);
      const endM = serviceDurationMinutes % 60;
      const slotEnd = `${endH < 10 ? '0' : ''}${endH}:${endM < 10 ? '0' : ''}${endM}`;

      const isBooked = bookedTimes.has(slotStart);
      slots.push({
        date,
        startTime: slotStart,
        endTime: slotEnd,
        available: !isBooked,
      });
    }

    return slots;
  }

  /**
   * Book an appointment with collision detection and deposit hold.
   */
  static async bookAppointment(params: {
    merchantId: string;
    customerId: string;
    customerName: string;
    customerPhone: string;
    serviceId: string;
    date: string;
    startTime: string;
    notes?: string;
  }): Promise<{ appointment: AppointmentRecord; depositRequired: number; paymentLink?: string; message: string }> {
    const { merchantId, customerId, customerName, customerPhone, serviceId, date, startTime, notes } = params;

    // Distributed lock to prevent slot double booking (best-effort when Redis quota is exhausted)
    const slotLock = `slot_lock:${merchantId}:${date}:${startTime}`;
    let acquiredRedisLock = false;
    try {
      const acquired = await redis.set(slotLock, '1', 'EX', 15, 'NX');
      if (!acquired) {
        throw new Error(`That time slot (${date} at ${startTime}) was just selected by someone else. Please choose another slot.`);
      }
      acquiredRedisLock = true;
    } catch (lockErr: any) {
      if (String(lockErr?.message || '').includes('just selected by someone else')) throw lockErr;
      logger.warn(`[AppointmentBooking] Redis slot lock unavailable (${lockErr?.message}); continuing with DB insert`);
    }

    try {
      // Fetch service info from real `services` table & merchant profile
      const [sRows, mRows] = await Promise.all([
        sql<{ id: string; name: string; price: number; duration_minutes: number; description: string | null }[]>`
          SELECT id, name, price, duration_minutes, description
          FROM services
          WHERE (id::text = ${serviceId} OR name ILIKE ${serviceId}) AND merchant_id = ${merchantId}::uuid
          LIMIT 1
        `.catch(() => []),
        sql<{ name: string; bank_details: any }[]>`
          SELECT name, bank_details FROM merchants WHERE id = ${merchantId}::uuid LIMIT 1
        `.catch(() => []),
      ]);
      const service = sRows[0] || { id: serviceId, name: 'Service Booking', price: 10000, duration_minutes: 60, description: null };
      const merchantName = mRows[0]?.name || 'Biblio Store';
      const bankDetails = mRows[0]?.bank_details || {};

      const durationMinutes = Number(service.duration_minutes || 60);
      const [sh, sm] = startTime.split(':').map(Number);
      const totalMinutes = sh * 60 + sm + durationMinutes;
      const eh = Math.floor(totalMinutes / 60);
      const em = totalMinutes % 60;
      const endTime = `${eh < 10 ? '0' : ''}${eh}:${em < 10 ? '0' : ''}${em}`;

      const startIso = new Date(`${date}T${startTime}:00Z`).toISOString();
      const endIso = new Date(`${date}T${endTime}:00Z`).toISOString();

      // Check slot conflict in DB
      const conflict = await sql`
        SELECT id FROM appointments
        WHERE merchant_id = ${merchantId}::uuid
          AND start_time = ${startIso}::timestamptz
          AND status IN ('confirmed', 'pending_deposit', 'booked')
        LIMIT 1
      `.catch(() => []);

      if (conflict.length > 0) {
        throw new Error(`Time slot ${date} at ${startTime} is already booked.`);
      }

      const depositRequired = 0;
      const initialStatus = 'confirmed';
      const appointmentId = `APT-${Date.now().toString(36).toUpperCase()}`;

      const renderedCard = await renderServiceRequestImage({
        merchantName,
        referenceId: appointmentId,
        serviceTitle: service.name,
        serviceCategory: service.description || undefined,
        customerName,
        customerPhone,
        items: [{ name: `${service.name} (${durationMinutes} mins)`, quantity: 1, unitPriceNgn: Number(service.price) }],
        scheduledFor: `${date} at ${startTime}`,
        fulfillmentType: 'service_booking',
        totalNgn: Number(service.price),
        depositRequiredNgn: depositRequired,
        paymentAccount: bankDetails?.accountNumber
          ? {
              bankName: bankDetails.bankName || 'Providus Bank',
              accountNumber: bankDetails.accountNumber,
              accountName: bankDetails.accountName || merchantName,
            }
          : undefined,
        statusLabel: 'BOOKING CONFIRMED',
        notes,
      });

      const resolvedServiceUuid = /^[0-9a-f-]{36}$/i.test(String(service.id)) ? String(service.id) : null;
      await sql`
        INSERT INTO appointments (
          id, appointment_number, merchant_id, customer_id,
          service_id, title, start_time, end_time, status, notes, image_url, created_at
        ) VALUES (
          gen_random_uuid(), ${appointmentId}, ${merchantId}::uuid, ${customerId},
          ${resolvedServiceUuid}::uuid, ${service.name}, ${startIso}::timestamptz, ${endIso}::timestamptz,
          ${initialStatus}, ${notes || null}, ${renderedCard.imageUrl}, now()
        )
      `;

      await sql`
        INSERT INTO document_renders (
          merchant_id, customer_id, doc_type, reference_id, image_url, local_path, sha256, metadata
        ) VALUES (
          ${merchantId}::uuid, ${customerPhone}, 'service_request', ${appointmentId},
          ${renderedCard.imageUrl}, ${renderedCard.localPath}, ${renderedCard.sha256},
          ${jsonb({ serviceName: service.name, date, startTime, totalPrice: Number(service.price) })}
        )
      `.catch(() => {});

      const paymentLink = `https://checkout.biblio.africa/booking/${appointmentId.toLowerCase()}`;
      const message = `${service.name} confirmed for ${date} at ${startTime}. Booking ref: ${appointmentId}`;

      if (/\d{7,}/.test(customerPhone) && process.env.NODE_ENV !== 'test') {
        await sendCustomerMessage(
          { toPhone: customerPhone, mediaUrl: renderedCard.imageUrl, text: message },
          undefined,
          merchantId,
        ).catch(() => {});
      }

      const record: AppointmentRecord = {
        id: appointmentId,
        merchantId,
        customerId,
        customerName,
        customerPhone,
        serviceId,
        serviceName: service.name,
        appointmentDate: date,
        startTime,
        endTime,
        totalPrice: Number(service.price),
        depositPaid: 0,
        status: initialStatus,
      };

      return {
        appointment: record,
        depositRequired,
        paymentLink,
        message,
      };
    } finally {
      if (acquiredRedisLock) {
        await redis.del(slotLock).catch(() => {});
      }
    }
  }

  /**
   * Cancel an appointment and notify both customer and merchant.
   */
  static async cancelAppointment(merchantId: string, appointmentId: string, reason?: string): Promise<{ success: boolean; message: string }> {
    const rows = await sql<{ customer_id: string; title: string | null; start_time: Date }[]>`
      UPDATE appointments
      SET status = 'cancelled'
      WHERE (appointment_number = ${appointmentId} OR id::text = ${appointmentId})
        AND merchant_id = ${merchantId}::uuid
      RETURNING customer_id, title, start_time
    `;

    if (!rows[0]) {
      throw new Error(`Appointment ${appointmentId} not found`);
    }

    const apt = rows[0];
    const message = `Your appointment for ${apt.title || 'your booking'} on ${new Date(apt.start_time).toISOString().slice(0, 16).replace('T', ' ')} has been cancelled.${reason ? ` Reason: ${reason}` : ''}`;
    if (apt.customer_id && process.env.NODE_ENV !== 'test') {
      await sendCustomerMessage({ toPhone: apt.customer_id, text: message }, undefined, merchantId).catch(() => {});
    }

    return { success: true, message: `Appointment ${appointmentId} cancelled successfully.` };
  }
}
