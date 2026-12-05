// DisplayApp — the customer-facing display for the web app.
// Polls the shop's Durable Object for real-time cart/sale updates.
// This is the web equivalent of the desktop's second BrowserWindow.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface CartItem {
  name: string;
  qty: number;
  price: number;
  line_total: number;
  unit?: string;
}

interface CartData {
  items: CartItem[];
  total: number;
  customer?: string;
}

interface ThankYouData {
  invoice_no: string;
  total: number;
  payment_mode: string;
}

type DisplayMode = 'idle' | 'cart' | 'thankyou';

export function DisplayApp() {
  const { t } = useTranslation();
  const [mode, setMode] = useState<DisplayMode>('idle');
  const [cart, setCart] = useState<CartData | null>(null);
  const [thankYou, setThankYou] = useState<ThankYouData | null>(null);

  // Poll for updates from the shop's Durable Object
  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const token = localStorage.getItem('pos_session');
        if (!token) return;

        const res = await fetch('/api/rpc', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${JSON.parse(token).token}`,
          },
          body: JSON.stringify({ channel: 'customer-display:getState', args: [] }),
        });

        if (!res.ok) return;
        const data = await res.json();
        if (!data.ok || !data.data) return;

        const state = data.data;
        if (cancelled) return;

        if (state.mode === 'thankyou' && state.thankYou) {
          setThankYou(state.thankYou);
          setMode('thankyou');
          setCart(null);
        } else if (state.mode === 'cart' && state.cart && state.cart.items.length > 0) {
          setCart(state.cart);
          setMode('cart');
          setThankYou(null);
        } else {
          setMode('idle');
          setCart(null);
          setThankYou(null);
        }
      } catch {
        /* ignore - keep showing last known state */
      }
    }

    poll();
    const interval = setInterval(poll, 1000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const currencySymbol = (window as any).getCurrencySymbol?.() ?? 'Rs';

  const formatMoney = (value: number) => {
    return `${currencySymbol} ${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  if (mode === 'idle') {
    return (
      <div className="display-root display-idle">
        <div className="display-idle-content">
          <div className="display-logo">Rokar POS</div>
          <div className="display-idle-text">{t('customerDisplay.ready')}</div>
        </div>
      </div>
    );
  }

  if (mode === 'thankyou' && thankYou) {
    return (
      <div className="display-root display-thankyou">
        <div className="display-thankyou-content">
          <div className="display-thankyou-icon">✓</div>
          <div className="display-thankyou-title">{t('customerDisplay.thankYou')}</div>
          <div className="display-invoice">{t('customerDisplay.invoice')} {thankYou.invoice_no}</div>
          <div className="display-total">{formatMoney(thankYou.total)}</div>
          <div className="display-payment-mode">{t('customerDisplay.paidWith')} {thankYou.payment_mode}</div>
        </div>
      </div>
    );
  }

  if (mode === 'cart' && cart) {
    return (
      <div className="display-root display-cart">
        <div className="display-header">
          <div className="display-shop-name">{t('customerDisplay.shopName')}</div>
          {cart.customer && <div className="display-customer">{t('customerDisplay.customer')} {cart.customer}</div>}
        </div>
        <div className="display-items">
          {cart.items.map((item, idx) => (
            <div key={idx} className="display-item">
              <div className="display-item-main">
                <span className="display-item-name">{item.name}</span>
                <span className="display-item-qty">
                  {item.qty} {item.unit ?? 'pcs'}
                </span>
              </div>
              <div className="display-item-price">{formatMoney(item.line_total)}</div>
            </div>
          ))}
        </div>
        <div className="display-total">
          <span>{t('customerDisplay.total')}</span>
          <span>{formatMoney(cart.total)}</span>
        </div>
      </div>
    );
  }

  return null;
}

export default DisplayApp;