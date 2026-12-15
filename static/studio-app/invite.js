// The invite page: copy the link, and draw it as a QR code (qrcode-generator, MIT) for a phone to scan.
(function () {
  var url = document.getElementById('url'); var btn = document.getElementById('copy');
  btn.addEventListener('click', function () {
    (navigator.clipboard ? navigator.clipboard.writeText(url.value) : Promise.reject()).then(function () { btn.textContent = 'Copied'; }, function () { url.select(); });
  });
  if (window.qrcode) { var q = qrcode(0, 'M'); q.addData(url.value); q.make(); document.getElementById('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); }
})();
