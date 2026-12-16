const nodemailer = require('nodemailer');

let transporter = null;

const getTransporter = () => {
    if (transporter) return transporter;

    // Generic / Amazon SES SMTP (recommended: email-smtp.<region>.amazonaws.com)
    if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
        const port = Number(process.env.SMTP_PORT) || 465;
        transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port,
            secure: port === 465,
            requireTLS: port === 587,
            auth: {
                user: process.env.SMTP_USER,
                pass: process.env.SMTP_PASS
            }
        });
        return transporter;
    }

    if (process.env.RESEND_API_KEY) {
        transporter = nodemailer.createTransport({
            host: 'smtp.resend.com',
            port: 465,
            secure: true,
            auth: {
                user: 'resend',
                pass: process.env.RESEND_API_KEY
            }
        });
        return transporter;
    }

    // Legacy fallback if someone still tests locally with Gmail SMTP
    if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
        transporter = nodemailer.createTransport({
            service: 'gmail',
            auth: {
                user: process.env.EMAIL_USER,
                pass: process.env.EMAIL_PASS
            }
        });
        return transporter;
    }

    return null;
};

const escapeHtml = (value) => {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
};

const extractEmailAddress = (value) => {
    const str = String(value || '').trim();
    const match = str.match(/<([^>]+)>/);
    return (match ? match[1] : str).trim();
};

const sendBookingEmail = async (data) => {
    const mailer = getTransporter();
    if (!mailer) {
        console.warn('Email skipped: SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY is not configured.');
        return false;
    }

    const rawFrom = process.env.EMAIL_FROM || process.env.EMAIL_USER;
    const fromEmail = extractEmailAddress(rawFrom);
    if (!fromEmail) {
        console.warn('Email skipped: EMAIL_FROM is not configured.');
        return false;
    }

    const companyName = (process.env.COMPANY_NAME || 'JHOLLYWOOD SANSKRITIK KALA MANCH PVT. LTD.').replace(/"/g, '');
    const formattedFrom = `"${companyName}" <${fromEmail}>`;

    const rawName = String(data.userDetails?.name || 'Guest').trim();
    const rawMovieTitle = String(data.movieTitle || 'Show').trim();
    const rawTicketId = String(data.ticketId || '').trim();
    const rawSeats = (data.seats || []).join(', ');
    const rawShowTime = String(data.time || '').trim();
    const rawTotalAmount = String(data.totalAmount ?? '').trim();

    const customerName = escapeHtml(rawName);
    const movieTitle = escapeHtml(rawMovieTitle);
    const ticketId = escapeHtml(rawTicketId);
    const seats = escapeHtml(rawSeats);
    const showTime = escapeHtml(rawShowTime);
    const totalAmount = escapeHtml(rawTotalAmount);

    const base64Content = data.qrCodeDataURL && data.qrCodeDataURL.includes('base64,')
        ? data.qrCodeDataURL.split('base64,')[1]
        : null;

    const plainText = [
        companyName,
        `Official E-Ticket Confirmation - ${rawTicketId}`,
        '',
        `Hello ${rawName},`,
        `Your booking for ${rawMovieTitle} is confirmed.`,
        '',
        `Ticket ID: ${rawTicketId}`,
        `Entry Ticket: ${rawSeats}`,
        `Show Time: ${rawShowTime}`,
        `Amount Paid: Rs. ${rawTotalAmount}`,
        '',
        'Please present the Ticket QR code or Ticket ID at the entrance gate for validation. Valid for one-time scan only.'
    ].join('\n');

    const mailOptionsUser = {
        from: formattedFrom,
        replyTo: process.env.EMAIL_REPLY_TO || fromEmail,
        to: data.userDetails.email,
        subject: `Official E-Ticket for ${rawMovieTitle} (${rawTicketId})`,
        text: plainText,
        html: `
            <div style="font-family: Arial, Helvetica, sans-serif; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; max-width: 600px; margin: 0 auto; color: #1e293b; background: #ffffff;">
                <p style="font-size: 12px; font-weight: bold; letter-spacing: 0.5px; color: #b91c1c; margin: 0 0 6px;">${escapeHtml(companyName)}</p>
                <h2 style="color: #0f172a; margin: 0 0 12px; font-size: 20px;">Official E-Ticket Confirmation</h2>
                <p style="margin: 0 0 8px;">Hello <b>${customerName}</b>,</p>
                <p style="margin: 0 0 16px;">Your booking for <b>${movieTitle}</b> is confirmed.</p>
                <div style="background: #f8fafc; padding: 18px; border: 1px solid #e2e8f0; border-radius: 10px; margin: 16px 0; text-align: center;">
                    <p style="font-size: 18px; margin: 0 0 12px;"><b>Ticket ID:</b> <span style="color: #b91c1c;">${ticketId}</span></p>
                    ${base64Content ? '<img src="cid:ticketqr" alt="Ticket QR Code" style="width: 200px; height: 200px; margin: 8px 0;">' : ''}
                    <div style="text-align: left; margin-top: 14px; border-top: 1px solid #e2e8f0; padding-top: 12px; font-size: 14px; line-height: 1.6;">
                        <p style="margin: 4px 0;"><b>Entry Ticket:</b> ${seats}</p>
                        <p style="margin: 4px 0;"><b>Show Time:</b> ${showTime}</p>
                        <p style="margin: 4px 0;"><b>Amount Paid:</b> ₹${totalAmount}</p>
                    </div>
                </div>
                <p style="font-size: 13px; color: #475569; margin: 0;">Please show the QR code above or your Ticket ID at the entrance gate for validation. Valid for one-time scan only.</p>
            </div>
        `,
        attachments: base64Content
            ? [
                {
                    filename: 'ticket-qr.png',
                    content: base64Content,
                    encoding: 'base64',
                    cid: 'ticketqr'
                }
            ]
            : []
    };

    try {
        await mailer.sendMail(mailOptionsUser);
        return true;
    } catch (err) {
        console.error('Error sending booking email:', err.message);
        return false;
    }
};

module.exports = { sendBookingEmail };
