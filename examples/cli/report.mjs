const region = process.argv[3]
const trails = [
  ['Reinebringen', 3.4],
  ['Offersøykammen', 5.2],
  ['Ryten', 8.7],
]
console.log(region + ' walking routes\n')
for (const [name, km] of trails) console.log(name.padEnd(22), km.toFixed(1), 'km')
