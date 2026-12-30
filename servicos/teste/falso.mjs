// Serviço de mentira para os testes: responde 200 em qualquer caminho, só em 127.0.0.1.
//   node falso.mjs <porta>
import http from 'node:http'

const porta = Number(process.argv[2] ?? 4499)
http
  .createServer((_pedido, resposta) => {
    resposta.writeHead(200, { 'content-type': 'text/plain' })
    resposta.end(`ok ${process.pid}`)
  })
  .listen(porta, '127.0.0.1', () => console.log(`falso de pé na ${porta}, processo ${process.pid}`))
