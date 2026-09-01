// Ligacao do app com o servidor de avisos (server/).
//
// Nao ha segredo aqui, e nao deve haver: este arquivo e servido publicamente,
// entao qualquer pessoa que abra o site le o conteudo dele. A chave VAPID
// publica e, por definicao, publica. O APP_SECRET, que libera a rota
// administrativa /run-now, fica so no Worker e na sua maquina.
//
// Com os campos vazios o app funciona normalmente e a secao de avisos aparece
// desativada.
window.LUQUE_CONFIG = {
  // URL do Worker, sem barra no fim.
  pushEndpoint: 'https://luquestoque-push.luquestoque.workers.dev',

  // Chave VAPID publica gerada no deploy (base64url).
  vapidPublicKey: 'BKAxD_zJ6c3L7Ivb5sr52LfLdPqOoaiZm68rTkkhhZn17j58UWRSJp73p90yRAKIz765PxJffc1neuKdZ9rOvYQ'
};
