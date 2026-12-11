import React from 'react';

export function PricingButton({ checkoutUrl }: { checkoutUrl?: string }) {
  const url =
    checkoutUrl ??
    'https://acme.lemonsqueezy.com/buy/9f8e7d6c-5b4a-3210-abcd-1234567890ef?embed=1';

  return (
    <>
      <script src="https://app.lemonsqueezy.com/assets/lemon.js" defer />
      <a
        href={url}
        className="lemonsqueezy-button"
        onClick={(e) => {
          e.preventDefault();
          (window as unknown as { LemonSqueezy?: { Url: { Open: (u: string) => void } } })
            .LemonSqueezy?.Url.Open(url);
        }}
      >
        Upgrade to Pro
      </a>
    </>
  );
}
