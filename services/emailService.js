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

const sendBookingEmail = async (data) => {
    const mailer = getTransporter();
    if (!mailer) {
        console.warn('Email skipped: SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY is not configured.');
        return false;
    }

    const fromAddress = process.env.EMAIL_FROM || process.env.EMAIL_USER;
    if (!fromAddress) {
        console.warn('Email skipped: EMAIL_FROM is not configured.');
        return false;
    }

    const customerName = escapeHtml(data.userDetails?.name || 'Guest');
    const movieTitle = escapeHtml(data.movieTitle || 'Movie Show');
    const ticketId = escapeHtml(data.ticketId);
    const seats = escapeHtml((data.seats || []).join(', '));
    const showTime = escapeHtml(data.time || '');
    const totalAmount = escapeHtml(data.totalAmount);

    const base64Content = data.qrCodeDataURL && data.qrCodeDataURL.includes('base64,')
        ? data.qrCodeDataURL.split('base64,')[1]
        : null;

    const mailOptionsUser = {
        from: fromAddress,
        to: data.userDetails.email,
        subject: `Booking Confirmed! - ${data.ticketId}`,
        html: `
            <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #ddd; max-width: 600px;">
                <h1 style="color: #e50914;">Congratulations ${customerName}!</h1>
                <p>Your booking for <b>${movieTitle}</b> is confirmed.</p>
                <div style="background: #f9f9f9; padding: 15px; border-radius: 8px; margin: 20px 0; text-align: center;">
                    <p style="font-size: 1.2rem; margin-bottom: 10px;"><b>Ticket ID:</b> <span style="color: #e50914;">${ticketId}</span></p>
                    ${base64Content ? '<img src="cid:ticketqr" alt="Ticket QR Code" style="width: 200px; height: 200px; margin: 10px 0;">' : ''}
                    <div style="text-align: left; margin-top: 15px; border-top: 1px solid #ddd; padding-top: 10px;">
                        <p><b>Passes / Seats:</b> ${seats}</p>
                        <p><b>Show Time:</b> ${showTime}</p>
                        <p><b>Amount Paid:</b> ₹${totalAmount}</p>
                    </div>
                </div>
                <p style="font-size: 0.9rem; color: #666;">Please show the QR code above or this Ticket ID at the cinema entrance for validation. Valid for one-time scan only.</p>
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
