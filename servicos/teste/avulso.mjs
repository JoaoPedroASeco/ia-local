// Rodada de mentira para os testes: espera um pouco, grava um arquivo e termina.
//   node avulso.mjs <arquivo de saída> [milissegundos]
import fs from 'node:fs'

const [arquivo, espera = '1500'] = process.argv.slice(2)
console.log('rodada avulsa começou')
setTimeout(() => {
  fs.writeFileSync(arquivo, `feito pelo processo ${process.pid}\n`)
  console.log('rodada avulsa terminou')
}, Number(espera))
