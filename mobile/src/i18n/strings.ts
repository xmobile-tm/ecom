import { SupportedLocale } from './locale';

type SlideStrings = {
  /**
   * Optional: the pill overlaid on the slide image. The delivery slide has
   * none -- it claimed same-day delivery in Ashgabat, which the business does
   * not promise -- and a slide without one simply renders the bare image.
   */
  badge?: string;
  title: string;
  description: string;
};

export type Strings = {
  onboarding: {
    skip: string;
    /**
     * Primary footer CTA on the last slide. It enters the app as a guest --
     * straight to the home page, no account -- because a first-launch user who
     * is still deciding should be able to look before signing anything.
     */
    cta: string;
    /** Secondary footer line: the opt-in route to /user/signup. */
    signUpPrompt: string;
    signUpLink: string;
    /** Fixed at three, one per slide, aligned with SLIDE_VISUALS. */
    slides: [SlideStrings, SlideStrings, SlideStrings];
  };
  app: {
    connectionErrorTitle: string;
    connectionErrorBody: string;
    retry: string;
    supportLink: string;
    /** The screen shown when the app's own code throws (CrashBoundary). */
    appErrorTitle: string;
    appErrorBody: string;
  };
};

/** The original copy the screens shipped with, kept verbatim. */
const tk: Strings = {
  onboarding: {
    skip: 'Geç',
    cta: 'Myhman hökmünde dowam et',
    signUpPrompt: 'Hasabyňyz ýokmy? ',
    signUpLink: 'Täze hasap döret',
    slides: [
      {
        badge: 'Sekuntlarda satyn alyň',
        title: 'Çalt söwda, hiç bir kynçylyksyz',
        description:
          'Müňlerçe hakyky önüm elimiziň astynda. Tapyň, deňeşdiriň we birnäçe basyşda satyn alyň.',
      },
      {
        badge: 'Alyjynyň goragy',
        title: 'Ygtybarly sargytlar hemişe',
        description:
          'Goralan töleg, barlanan satyjylar we her satyn almada resmi kepillik. Doly ynam bilen söwda ediň.',
      },
      {
        title: 'Çalt eltip berme, gapyňyza çenli',
        description:
          'Türkmenistanyň ähli welaýatlaryna eltip berýäris. Sargydyňyz gelende nagt töläň.',
      },
    ],
  },
  app: {
    connectionErrorTitle: 'XMobile bilen baglanyp bolmady',
    connectionErrorBody:
      'Internet baglanyşygyňyzy barlaň. Internetiňiz bar bolsa we VPN ýa-da proksi ulanýan bolsaňyz, ony öçürip täzeden synanyşyň.',
    retry: 'Täzeden synanyş',
    supportLink: 'Goldaw gullugyna ýüz tutuň',
    appErrorTitle: 'Näsazlyk ýüze çykdy',
    appErrorBody:
      'Programmada ýalňyşlyk ýüze çykdy. Ony täzeden açmak üçin «Täzeden synanyş» düwmesine basyň.',
  },
};

const ru: Strings = {
  onboarding: {
    skip: 'Пропустить',
    cta: 'Продолжить как гость',
    signUpPrompt: 'Нет аккаунта? ',
    signUpLink: 'Зарегистрироваться',
    slides: [
      {
        badge: 'Покупайте за секунды',
        title: 'Быстрые покупки, без лишних хлопот',
        description:
          'Тысячи оригинальных товаров под рукой. Находите, сравнивайте и покупайте в несколько касаний.',
      },
      {
        badge: 'Защита покупателя',
        title: 'Надёжные заказы всегда',
        description:
          'Защищённая оплата, проверенные продавцы и официальная гарантия на каждую покупку. Покупайте с полной уверенностью.',
      },
      {
        title: 'Быстрая доставка, прямо до двери',
        description:
          'Доставляем во все велаяты Туркменистана. Оплатите наличными при получении заказа.',
      },
    ],
  },
  app: {
    connectionErrorTitle: 'Не удалось подключиться к XMobile',
    connectionErrorBody:
      'Проверьте подключение к интернету. Если интернет работает и вы используете VPN или прокси, отключите его и попробуйте снова.',
    retry: 'Повторить',
    supportLink: 'Обратиться в поддержку',
    appErrorTitle: 'Что-то пошло не так',
    appErrorBody:
      'В приложении произошла ошибка. Нажмите «Повторить», чтобы открыть его снова.',
  },
};

const en: Strings = {
  onboarding: {
    skip: 'Skip',
    cta: 'Continue as a guest',
    signUpPrompt: "Don't have an account? ",
    signUpLink: 'Sign up',
    slides: [
      {
        badge: 'Buy in seconds',
        title: 'Fast shopping, without the hassle',
        description:
          'Thousands of genuine products at your fingertips. Find, compare and buy in a few taps.',
      },
      {
        badge: 'Buyer protection',
        title: 'Reliable orders, every time',
        description:
          'Protected payments, verified sellers and an official warranty on every purchase. Shop with complete confidence.',
      },
      {
        title: 'Fast delivery, right to your door',
        description:
          'We deliver to every velayat of Turkmenistan. Pay in cash when your order arrives.',
      },
    ],
  },
  app: {
    connectionErrorTitle: "Can't connect to XMobile",
    connectionErrorBody:
      'Check your internet connection. If you have internet access and are using a VPN or proxy, try turning it off, then try again.',
    retry: 'Try again',
    supportLink: 'Contact support',
    appErrorTitle: 'Something went wrong',
    appErrorBody: 'The app ran into an error. Tap Try again to reopen it.',
  },
};

const tr: Strings = {
  onboarding: {
    skip: 'Geç',
    cta: 'Misafir olarak devam et',
    signUpPrompt: 'Hesabınız yok mu? ',
    signUpLink: 'Kayıt ol',
    slides: [
      {
        badge: 'Saniyeler içinde satın alın',
        title: 'Hızlı alışveriş, hiç zahmetsiz',
        description:
          'Binlerce orijinal ürün elinizin altında. Bulun, karşılaştırın ve birkaç dokunuşla satın alın.',
      },
      {
        badge: 'Alıcı koruması',
        title: 'Her zaman güvenli siparişler',
        description:
          'Korumalı ödeme, doğrulanmış satıcılar ve her alışverişte resmi garanti. Tam bir güvenle alışveriş edin.',
      },
      {
        title: 'Hızlı teslimat, kapınıza kadar',
        description:
          "Türkmenistan'ın tüm velayetlerine teslimat yapıyoruz. Siparişiniz geldiğinde nakit ödeyin.",
      },
    ],
  },
  app: {
    connectionErrorTitle: "XMobile'a bağlanılamadı",
    connectionErrorBody:
      'İnternet bağlantınızı kontrol edin. İnternetiniz varsa ve VPN veya proxy kullanıyorsanız, kapatıp tekrar deneyin.',
    retry: 'Tekrar dene',
    supportLink: 'Destek ekibine başvurun',
    appErrorTitle: 'Bir sorun oluştu',
    appErrorBody:
      'Uygulamada bir hata oluştu. Yeniden açmak için "Tekrar dene" düğmesine dokunun.',
  },
};

/**
 * 'ch' (the Chärjew dialect) intentionally reuses the Turkmen bundle. The two
 * are the same language and differ only in wording -- compare src/i18n/tk.json
 * with src/i18n/ch.json on the web side -- so standard Turkmen reads correctly
 * to a Chärjew speaker in the meantime. Replace with dialect copy from a native
 * speaker when it is available; nothing else needs to change.
 */
const BUNDLES: Record<SupportedLocale, Strings> = { en, ru, tk, ch: tk, tr };

export function getStrings(locale: SupportedLocale): Strings {
  return BUNDLES[locale];
}
