// pdfExporter.js - 高解像度PDF生成 & AirPrint印刷制御モジュール (iPadOS 17/18/26 & ホーム画面PWA完全対応)

const PdfExporter = {
  lastGeneratedPdf: null,
  lastPrintRequest: { elementId: 'a4-sheet', filename: '今日の活動.pdf' },
  toastTimer: null,

  /**
   * ホーム画面に追加されたPWA（スタンドアロンモード）かどうかを判定
   */
  isStandaloneMode: function () {
    return (
      window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
    );
  },

  /**
   * iOS / iPadOS デバイスかどうかを判定（iPadOS 13以降のMacIntel偽装にも対応）
   */
  isIOS: function () {
    const ua = navigator.userAgent || '';
    const isAppleMobile = /iPad|iPhone|iPod/.test(ua);
    const isIPadOSDesktopUA = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
    return isAppleMobile || isIPadOSDesktopUA;
  },

  /**
   * 印刷用モーダル・トーストのイベント初期化
   */
  initUI: function () {
    const modal = document.getElementById('print-ready-modal');
    const btnCloseModal = document.getElementById('btn-close-print-modal');
    const btnAirPrintShare = document.getElementById('btn-trigger-airprint-share');
    const btnPdfFallback = document.getElementById('btn-trigger-pdf-download-fallback');

    const toast = document.getElementById('print-fallback-toast');
    const btnToastPrintPdf = document.getElementById('btn-toast-print-pdf');
    const btnCloseToast = document.getElementById('btn-close-print-toast');

    btnCloseModal?.addEventListener('click', () => this.closePrintReadyModal());
    modal?.addEventListener('click', (e) => {
      if (e.target === modal) this.closePrintReadyModal();
    });

    btnAirPrintShare?.addEventListener('click', async () => {
      await this.triggerAirPrintShare();
    });

    btnPdfFallback?.addEventListener('click', () => {
      this.triggerCachedPdfDownload();
    });

    btnToastPrintPdf?.addEventListener('click', async () => {
      this.hideFallbackToast();
      await this.printViaPdfShare(
        this.lastPrintRequest.elementId,
        this.lastPrintRequest.filename
      );
    });

    btnCloseToast?.addEventListener('click', () => this.hideFallbackToast());
  },

  openPrintReadyModal: function () {
    const modal = document.getElementById('print-ready-modal');
    if (modal) modal.classList.remove('hidden');
  },

  closePrintReadyModal: function () {
    const modal = document.getElementById('print-ready-modal');
    if (modal) modal.classList.add('hidden');
  },

  showFallbackToast: function () {
    const toast = document.getElementById('print-fallback-toast');
    if (!toast) return;
    toast.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      toast.classList.add('hidden');
    }, 10000);
  },

  hideFallbackToast: function () {
    const toast = document.getElementById('print-fallback-toast');
    if (toast) toast.classList.add('hidden');
    clearTimeout(this.toastTimer);
  },

  /**
   * 印刷を実行（環境に応じて最適な方法を自動選択）
   * @param {string} elementId A4シートの要素ID
   * @param {string} filename PDF化する場合のファイル名
   */
  printA4: function (elementId = 'a4-sheet', filename = '今日の活動.pdf') {
    this.lastPrintRequest = { elementId, filename };
    this.hideFallbackToast();

    // iPad / iPhone のホーム画面アプリ（スタンドアロンPWA）では
    // iPadOS 17/18以降 window.print() が無反応になるWebKit仕様があるため、
    // A4高画質PDFを作成してiOSの標準プリントメニュー（AirPrint）へ誘導する
    if (this.isStandaloneMode()) {
      this.printViaPdfShare(elementId, filename);
      return;
    }

    // 通常のブラウザ（Safari / Chrome等）では同期的に window.print() を起動
    let printDialogDetected = false;
    const markDetected = () => {
      printDialogDetected = true;
      this.hideFallbackToast();
    };

    window.addEventListener('beforeprint', markDetected, { once: true });
    window.addEventListener('blur', markDetected, { once: true });

    const startTime = Date.now();
    try {
      window.print();
    } catch (e) {
      console.error('window.printエラー:', e);
      this.printViaPdfShare(elementId, filename);
      return;
    }
    const elapsed = Date.now() - startTime;
    if (elapsed > 300) {
      printDialogDetected = true;
    }

    // iOS/iPadOS通常Safariでも万が一ポップアップブロック等で印刷画面が開かなかった場合の保険
    if (this.isIOS()) {
      setTimeout(() => {
        window.removeEventListener('beforeprint', markDetected);
        window.removeEventListener('blur', markDetected);
        if (!printDialogDetected) {
          this.showFallbackToast();
        }
      }, 700);
    }
  },

  /**
   * A4 PDFを生成して iOS標準共有シート（AirPrintプリント機能付き）を起動
   */
  printViaPdfShare: async function (elementId = 'a4-sheet', filename = '今日の活動.pdf') {
    const result = await this.generatePdf(elementId, filename, '印刷用データを作成中...');
    if (!result) return;

    this.lastGeneratedPdf = result;

    // そのまま共有シート（プリント）が開ける場合は即起動を試行
    if (navigator.canShare && navigator.canShare({ files: [result.file] })) {
      try {
        await navigator.share({
          files: [result.file],
          title: filename
        });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') {
          // ユーザーがシートを閉じただけなので何もしない
          return;
        }
        // NotAllowedError（生成中の待機でユーザージェスチャー期限切れ）等の場合は
        // 確実にワンタップで開けるモーダルを表示する
        console.log('共有シート自動起動スキップ（モーダルから起動します）:', err?.name);
      }
    }

    this.openPrintReadyModal();
  },

  /**
   * 印刷準備完了モーダルから即座（0ms・ユーザージェスチャー内）に共有シート/AirPrintを開く
   */
  triggerAirPrintShare: async function () {
    const cached = this.lastGeneratedPdf;
    if (!cached) {
      this.closePrintReadyModal();
      return;
    }

    if (navigator.canShare && navigator.canShare({ files: [cached.file] })) {
      try {
        await navigator.share({
          files: [cached.file],
          title: cached.filename
        });
        this.closePrintReadyModal();
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return;
        }
        console.error('AirPrint共有エラー:', err);
      }
    }

    // Web Share API (files) 非対応の環境ではPDFを新しいタブで開く／保存する
    this.triggerCachedPdfDownload();
  },

  /**
   * キャッシュ済みPDFをダウンロードまたは新規タブ表示
   */
  triggerCachedPdfDownload: function () {
    const cached = this.lastGeneratedPdf;
    if (!cached) return;

    try {
      cached.pdf.save(cached.filename);
    } catch (e) {
      const url = URL.createObjectURL(cached.blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    this.closePrintReadyModal();
  },

  /**
   * html2canvas撮影用に、元要素の計算済みpxスタイルをクローン要素に焼き付ける
   * （cqi単位・flexbox・textarea改行切れ・object-fit: cover崩れを完全に解消）
   */
  applyComputedStylesForCapture: function (origRoot, clonedRoot) {
    // 1. 主要セレクタの計算済みpx値をコピー（cqi等のContainer Query単位対策）
    const styleSelectors = [
      { sel: null, props: ['width', 'height', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] },
      { sel: '.a4-header-container', props: ['height', 'minHeight', 'marginBottom'] },
      { sel: '.report-title-text', props: ['fontSize', 'lineHeight'] },
      { sel: '.report-date-text', props: ['fontSize', 'lineHeight'] },
      { sel: '.class-icon-slot', props: ['width', 'height'] },
      { sel: '.header-right-side', props: ['width'] },
      { sel: '.header-form1', props: ['paddingBottom', 'borderBottomWidth'] },
      { sel: '.header-form2', props: ['gap'] },
      { sel: '.speech-bubble', props: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderRadius'] },
      { sel: '.speech-tail', props: ['right', 'borderTopWidth', 'borderBottomWidth', 'borderLeftWidth'] },
      { sel: '.a4-grid-content', props: ['gap', 'width', 'height'] },
      { sel: '.photo-slot', props: ['borderRadius'] },
      { sel: '.comment-box', props: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderRadius', 'borderWidth'] },
      { sel: '.comment-text', props: ['fontSize', 'lineHeight', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'width'] },
      { sel: '.comment-text-inner', props: ['fontSize', 'lineHeight', 'width'] }
    ];

    styleSelectors.forEach(({ sel, props }) => {
      const origEls = sel ? origRoot.querySelectorAll(sel) : [origRoot];
      const clonedEls = sel ? clonedRoot.querySelectorAll(sel) : [clonedRoot];
      const count = Math.min(origEls.length, clonedEls.length);

      for (let i = 0; i < count; i++) {
        const cs = window.getComputedStyle(origEls[i]);
        props.forEach((prop) => {
          if (cs[prop]) {
            clonedEls[i].style[prop] = cs[prop];
          }
        });
      }
    });

    // 2. 操作UI・バッジ類をクローン側で確実に非表示
    clonedRoot.querySelectorAll('.no-print, .slot-actions, .index-badge').forEach((el) => {
      el.style.display = 'none';
    });

    // 2.5. タイトル・吹き出しの文字上下切れを完全防止
    clonedRoot.querySelectorAll('.report-title-text, .speech-bubble').forEach((el) => {
      el.style.overflow = 'visible';
    });

    // 3. コメントテキストが複数行で一切途切れないようスタイルを明示固定
    clonedRoot.querySelectorAll('.comment-text').forEach((el) => {
      el.style.overflow = 'hidden';
      el.style.flex = '1';
      el.style.minHeight = '0';
      el.style.display = 'block';
    });
    clonedRoot.querySelectorAll('.comment-text-inner').forEach((el) => {
      el.style.whiteSpace = 'pre-wrap';
      el.style.overflowWrap = 'anywhere';
      el.style.wordBreak = 'break-word';
      el.style.height = 'auto';
      el.style.overflow = 'visible';
      el.style.display = 'block';
    });

    // 4. 万が一textareaが残っていた場合もdivに変換（html2canvasの1行切れバグ対策）
    clonedRoot.querySelectorAll('textarea').forEach((ta) => {
      const div = clonedRoot.ownerDocument.createElement('div');
      div.textContent = ta.value;
      div.style.cssText = ta.style.cssText;
      div.style.whiteSpace = 'pre-wrap';
      div.style.overflowWrap = 'anywhere';
      div.style.wordBreak = 'break-word';
      div.style.flex = '1';
      div.style.width = '100%';
      div.style.overflow = 'hidden';
      ta.parentNode?.replaceChild(div, ta);
    });

    // 5. 写真の object-fit: cover が html2canvas で縦横比崩れしないよう background-size: cover 化
    const origSlots = origRoot.querySelectorAll('.photo-slot');
    const clonedSlots = clonedRoot.querySelectorAll('.photo-slot');
    const slotCount = Math.min(origSlots.length, clonedSlots.length);

    for (let i = 0; i < slotCount; i++) {
      const origImg = origSlots[i].querySelector('img');
      const clonedImg = clonedSlots[i].querySelector('img');
      if (origImg && clonedImg && origImg.src && origImg.naturalWidth > 0) {
        const w = origSlots[i].clientWidth;
        const h = origSlots[i].clientHeight;
        const coverDiv = clonedRoot.ownerDocument.createElement('div');
        coverDiv.style.width = w > 0 ? `${w}px` : '100%';
        coverDiv.style.height = h > 0 ? `${h}px` : '100%';
        coverDiv.style.backgroundImage = `url("${origImg.src}")`;
        coverDiv.style.backgroundSize = 'cover';
        coverDiv.style.backgroundRepeat = 'no-repeat';
        coverDiv.style.backgroundPosition = origImg.style.objectPosition || 'center center';
        clonedImg.parentNode?.replaceChild(coverDiv, clonedImg);
      }
    }
  },

  /**
   * A4シートをHTMLから高精細PDF（jsPDF + Blob + File）へ変換
   */
  generatePdf: async function (elementId, filename = '今日の活動.pdf', loadingMessage = 'PDFを作成中...') {
    const element = document.getElementById(elementId);
    if (!element) return null;

    const loadingOverlay = document.getElementById('loading-overlay');
    if (loadingOverlay) {
      const textSpan = loadingOverlay.querySelector('span');
      if (textSpan) textSpan.textContent = loadingMessage;
      loadingOverlay.classList.remove('hidden');
    }

    try {
      // Webフォントのロード完了を待機
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }

      // 操作用ボタン等を一時的に隠す
      element.classList.add('exporting-pdf');

      // デバイス幅に応じた安全かつ高精細なスケール算出（iPadメモリ上限対策しつつ250DPI相当を維持）
      const targetWidthPx = 2100;
      const computedScale = Math.min(3, Math.max(2, targetWidthPx / Math.max(1, element.offsetWidth)));

      const canvas = await html2canvas(element, {
        scale: computedScale,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#ffffff',
        logging: false,
        scrollX: 0,
        scrollY: 0,
        windowWidth: document.documentElement.offsetWidth,
        onclone: (clonedDoc) => {
          // Tailwind Preflight の img { display: block } によるテキスト下ズレをクローン側でも完全防止
          const fixStyle = clonedDoc.createElement('style');
          fixStyle.textContent = 'img { display: inline-block !important; }';
          clonedDoc.head.appendChild(fixStyle);

          const clonedSheet = clonedDoc.getElementById(elementId);
          if (clonedSheet) {
            this.applyComputedStylesForCapture(element, clonedSheet);
          }
        }
      });

      element.classList.remove('exporting-pdf');

      const imgData = canvas.toDataURL('image/jpeg', 0.96);

      // jsPDF (A4 縦: 210mm x 297mm)
      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4'
      });

      pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297);

      const blob = pdf.output('blob');
      const file = new File([blob], filename, { type: 'application/pdf' });

      return { pdf, blob, file, filename };
    } catch (error) {
      element.classList.remove('exporting-pdf');
      console.error('PDF生成エラー:', error);
      alert('PDFの作成中にエラーが発生しました。もう一度お試しください。');
      return null;
    } finally {
      if (loadingOverlay) loadingOverlay.classList.add('hidden');
    }
  },

  /**
   * html2canvas + jsPDF を使用したダイレクトPDFダウンロード
   * @param {string} elementId A4シートの要素ID
   * @param {string} filename 出力ファイル名
   */
  downloadPdf: async function (elementId, filename = '今日の活動.pdf') {
    const result = await this.generatePdf(elementId, filename, 'PDFを作成中...');
    if (!result) return;

    this.lastGeneratedPdf = result;

    // ホーム画面アプリ（スタンドアロンPWA）の場合は、共有シートから「ファイルに保存」「プリント」両方選べるようにする
    if (this.isStandaloneMode() && navigator.canShare && navigator.canShare({ files: [result.file] })) {
      try {
        await navigator.share({
          files: [result.file],
          title: filename
        });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        this.openPrintReadyModal();
        return;
      }
    }

    // 通常のブラウザではそのままPDFをダウンロード保存
    result.pdf.save(filename);
  }
};

window.PdfExporter = PdfExporter;
