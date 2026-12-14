import { useState, useEffect, useRef } from 'react'
import {
  Nfc,
  CheckCircle2,
  AlertTriangle,
  XOctagon,
  Camera,
  Clock,
  ClipboardList,
  Lock,
  Send,
  Wrench,
  Trash2,
  Play
} from 'lucide-react'
import { dbLocal, procesarColasPendientes, subirFotoBase64 } from '../lib/dbOffline'
import { comprimirImagen } from '../lib/imageUtils'
import { supabase } from '../lib/supabase'

const SUBSISTEMAS = [
  'Mecánico / Husillo / Guías',
  'Hidráulico / Lubricación / Taladrina',
  'Eléctrico / Control CNC',
  'Neumático',
  'Sistema de Izaje (Cable / Gancho)',
  'Limpieza / Viruta',
  'Sin Anomalías (Equipo OK)'
]

const obtenerEstadoOrden = (orden) =>
  String(orden.estado_orden || orden.estado || 'pendiente').toLowerCase()

const obtenerCodigoCorto = (orden) =>
  String(orden.codigo_equipo || '').split('—')[0].trim()

const normalizarOrden = (orden) => ({
  ...orden,
  codigo_equipo: obtenerCodigoCorto(orden)
})

const esOrdenActiva = (orden) => {
  const estado = obtenerEstadoOrden(orden)
  return estado !== 'completada' && estado !== 'cerrada'
}

export default function VistaMecanico({ usuario, enLinea, onSyncRequest, equiposRevision }) {
  const [pestana, setPestana] = useState('escaner') // 'escaner' | 'ordenes'
  const [equipos, setEquipos] = useState([])
  const [equipoActivo, setEquipoActivo] = useState(null)
  const [modoIngreso, setModoIngreso] = useState('NFC')

  // Estado NFC
  const [nfcSoportado, setNfcSoportado] = useState(false)
  const [nfcEscuchando, setNfcEscuchando] = useState(false)
  const [mensajeNfc, setMensajeNfc] = useState('')

  // Modal PIN Supervisor (Ingreso Manual de Emergencia)
  const [mostrarModalPin, setMostrarModalPin] = useState(false)
  const [pinSup, setPinSup] = useState('')
  const [errorPinSup, setErrorPinSup] = useState('')
  const [equipoManualPre, setEquipoManualPre] = useState('TT-01')

  // Checklist y Formulario de Terreno
  const [tipoRegistro, setTipoRegistro] = useState('Checklist Diario')
  const [preguntasChecklist, setPreguntasChecklist] = useState([])
  const [respuestas, setRespuestas] = useState({})
  const [subsistema, setSubsistema] = useState('Sin Anomalías (Equipo OK)')
  const [modoHoras, setModoHoras] = useState('TURNO_COMPLETO') // 'TURNO_COMPLETO' | 'PARCIAL'
  const [horasParciales, setHorasParciales] = useState('2.0')
  const [tiempoParadaMin, setTiempoParadaMin] = useState(0)
  const [tiempoReparacionMin, setTiempoReparacionMin] = useState(0)
  const [observaciones, setObservaciones] = useState('')
  const [fotoBase64, setFotoBase64] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const [avisoExito, setAvisoExito] = useState('')

  // Órdenes asignadas desde el supervisor
  const [ordenes, setOrdenes] = useState([])
  const [ordenCerrando, setOrdenCerrando] = useState(null)
  const [notasCierre, setNotasCierre] = useState('')
  const [fotoCierreBase64, setFotoCierreBase64] = useState(null)
  const [cerrando, setCerrando] = useState(false)
  const cierreEnCursoRef = useRef(false)

  const cargarDatosLocales = async () => {
    const listaEquipos = await dbLocal.equipos.toArray()
    setEquipos(listaEquipos)
    const listaOrdenes = await dbLocal.ordenes_recibidas.toArray()
    setOrdenes(
      listaOrdenes
        .map(normalizarOrden)
        .filter(esOrdenActiva)
    )
  }

  const cargarOrdenesDesdeNube = async () => {
    if (!supabase) {
      console.error('Error al leer órdenes: Supabase no está configurado.')
      return
    }

    const { data, error } = await supabase
      .from('ordenes_mantenimiento')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Error al leer órdenes:', error.message)
      return
    }

    setOrdenes(
      (data || [])
        .map(normalizarOrden)
        .filter(esOrdenActiva)
    )
  }

  useEffect(() => {
    const cargarAlEntrar = async () => {
      await cargarDatosLocales()
      await cargarOrdenesDesdeNube()
    }

    cargarAlEntrar()
    window.addEventListener('online', cargarOrdenesDesdeNube)
    if ('NDEFReader' in window) {
      setNfcSoportado(true)
      iniciarLectorNfc()
    }

    return () => window.removeEventListener('online', cargarOrdenesDesdeNube)
  }, [])

  useEffect(() => {
    if (equiposRevision > 0) cargarDatosLocales()
  }, [equiposRevision])

  // Activar antena Web NFC en Android Chrome
  const iniciarLectorNfc = async () => {
    try {
      const ndef = new window.NDEFReader()
      await ndef.scan()
      setNfcEscuchando(true)
      setMensajeNfc('Antena NFC activa: acerca el teléfono a la placa imantada.')

      ndef.onreading = ({ message }) => {
        for (const record of message.records) {
          if (record.recordType === 'text' || record.recordType === 'url') {
            const decoder = new TextDecoder(record.encoding || 'utf-8')
            const textoLeido = decoder.decode(record.data).trim().toUpperCase()
            // Extraer código si viene como URL (ej. .../TT-01) o texto directo (TT-01)
            const codigoExtraido = textoLeido.includes('/')
              ? textoLeido.split('/').pop()
              : textoLeido
            seleccionarEquipoPorCodigo(codigoExtraido, 'NFC')
          }
        }
      }
    } catch (err) {
      setNfcEscuchando(false)
      setMensajeNfc('Toca "Activar Antena NFC" o usa el selector de demostración.')
    }
  }

  const seleccionarEquipoPorCodigo = async (codigo, origen = 'NFC') => {
    const encontrado = await dbLocal.equipos.get(codigo)
    if (!encontrado) {
      setMensajeNfc(`Etiqueta leída (${codigo}), pero no coincide con los 10 equipos de MRM.`)
      return
    }
    const pautas = await dbLocal.plantillas_checklist
      .where('familia')
      .equals(encontrado.familia)
      .sortBy('orden')

    const respuestasIniciales = {}
    pautas.forEach((p) => {
      respuestasIniciales[p.id] = 'OK'
    })

    setEquipoActivo(encontrado)
    setModoIngreso(origen)
    setPreguntasChecklist(pautas)
    setRespuestas(respuestasIniciales)
    setTipoRegistro('Checklist Diario')
    setSubsistema('Sin Anomalías (Equipo OK)')
    setTiempoParadaMin(0)
    setTiempoReparacionMin(0)
    setObservaciones('')
    setFotoBase64(null)
    setAvisoExito('')
  }

  // Validar PIN de supervisor para apertura manual sin etiqueta NFC
  const confirmarIngresoManual = async () => {
    const supervisores = await dbLocal.usuarios.where('rol').equals('supervisor').toArray()
    const valido = supervisores.some((s) => String(s.pin) === pinSup.trim())
    if (!valido) {
      setErrorPinSup('PIN de supervisor inválido.')
      return
    }
    setMostrarModalPin(false)
    setPinSup('')
    setErrorPinSup('')
    seleccionarEquipoPorCodigo(equipoManualPre, 'MANUAL_SUPERVISOR')
  }

  // Captura y compresión de fotografía
  const manejarCapturaFoto = async (e, esCierre = false) => {
    const archivo = e.target.files?.[0]
    if (!archivo) return
    const comprimida = await comprimirImagen(archivo)
    if (esCierre) {
      setFotoCierreBase64(comprimida)
    } else {
      setFotoBase64(comprimida)
    }
  }

  // Guardar reporte o checklist (funciona 100% offline y sube al reconectar)
  const enviarReporte = async () => {
    if (!equipoActivo) return
    setGuardando(true)

    const valoresChecklist = Object.values(respuestas)
    const yaEstabaDetenida = equipoActivo.estado_actual === 'DETENIDA POR FALLA'
    const hayFalla =
      yaEstabaDetenida ||
      valoresChecklist.includes('FALLA') ||
      tipoRegistro === 'Correctivo (Falla)'
    const hayObs = valoresChecklist.includes('OBS')

    let estadoResultante = '100% Operativo'
    let nuevoEstadoEquipo = 'EN MARCHA'

    if (hayFalla) {
      estadoResultante = 'Detenido / Fuera de Servicio'
      nuevoEstadoEquipo = 'DETENIDA POR FALLA'
    } else if (hayObs) {
      estadoResultante = 'Operativo con Observación'
      nuevoEstadoEquipo = 'EN MARCHA'
    }

    // Cálculo de horas máquina para el Horómetro Virtual
    let horasSumadas = 0
    if (!hayFalla && tipoRegistro === 'Checklist Diario') {
      if (modoHoras === 'TURNO_COMPLETO') {
        horasSumadas = Math.max(0, Number(equipoActivo.horas_turno_base || 9) - Number(tiempoParadaMin) / 60)
      } else {
        horasSumadas = Math.max(0, parseFloat(horasParciales) || 0)
      }
    }
    horasSumadas = Math.round(horasSumadas * 100) / 100
    const nuevasHorasTotales = Math.round((Number(equipoActivo.horometro_virtual || 0) + horasSumadas) * 100) / 100

    // Formatear detalle del checklist
    const detalleChecklist = preguntasChecklist.map((p) => ({
      punto: p.punto_inspeccion,
      estado: respuestas[p.id] || 'OK'
    }))

    const registro = {
      codigo_equipo: equipoActivo.codigo_equipo,
      usuario_nombre: usuario.nombre_completo,
      usuario_codigo: usuario.codigo_interno,
      tipo_registro: tipoRegistro,
      modo_ingreso: modoIngreso,
      subsistema_afectado: hayFalla && subsistema === 'Sin Anomalías (Equipo OK)' ? 'Mecánico / Husillo / Guías' : subsistema,
      respuestas_checklist: detalleChecklist,
      estado_resultante: estadoResultante,
      horas_maquina_sumadas: horasSumadas,
      tiempo_parada_min: Number(tiempoParadaMin) || 0,
      tiempo_reparacion_min: Number(tiempoReparacionMin) || 0,
      observaciones: observaciones.trim(),
      foto_base64: fotoBase64,
      fecha_creacion_local: new Date().toISOString(),
      nuevo_estado_equipo: nuevoEstadoEquipo,
      nuevas_horas_equipo: nuevasHorasTotales,
      sincronizado: 0
    }

    // 1. Guardar en cola local IndexedDB
    await dbLocal.cola_reportes.add(registro)

    // 2. Actualizar estado y horómetro virtual localmente de inmediato
    await dbLocal.equipos.update(equipoActivo.codigo_equipo, {
      estado_actual: nuevoEstadoEquipo,
      horometro_virtual: nuevasHorasTotales
    })

    // 3. Si hay internet, disparar sincronización inmediata
    if (navigator.onLine) {
      await procesarColasPendientes()
    }
    if (onSyncRequest) await onSyncRequest()

    await cargarDatosLocales()
    setGuardando(false)
    setEquipoActivo(null)
    setAvisoExito(
      navigator.onLine
        ? `Reporte de ${equipoActivo.codigo_equipo} enviado y sincronizado en vivo con el supervisor.`
        : `Sin internet: Reporte de ${equipoActivo.codigo_equipo} guardado localmente. Se subirá automáticamente al reconectar.`
    )
  }

  // Completar una orden asignada por el supervisor
  const completarOrden = async (e) => {
    if (e) e.preventDefault()
    if (!ordenCerrando || cierreEnCursoRef.current) return

    cierreEnCursoRef.current = true
    setCerrando(true)
    try {
      const fechaCierre = new Date().toISOString()
      const notas = notasCierre.trim() || `Ejecutado por ${usuario.nombre_completo}`

      if (navigator.onLine) {
        if (!supabase) throw new Error('Supabase no está configurado.')

        const fotoCierreUrl = await subirFotoBase64(
          fotoCierreBase64,
          `CIERRE_${ordenCerrando.codigo_equipo}`
        )
        const { error } = await supabase
          .from('ordenes_mantenimiento')
          .update({
            estado_orden: 'COMPLETADA',
            notas_cierre: notas,
            foto_cierre_url: fotoCierreUrl,
            fecha_cierre: fechaCierre
          })
          .eq('id', ordenCerrando.id)

        if (error) throw error

        const cierresPendientes = await dbLocal.cola_cierres
          .where('orden_id')
          .equals(ordenCerrando.id)
          .toArray()
        await dbLocal.cola_cierres.bulkDelete(
          cierresPendientes.map((cierre) => cierre.local_id)
        )
      } else {
        const cierrePendiente = {
          orden_id: ordenCerrando.id,
          codigo_equipo: ordenCerrando.codigo_equipo,
          notas_cierre: notas,
          foto_base64: fotoCierreBase64,
          fecha_cierre: fechaCierre,
          sincronizado: 0
        }
        const cierreExistente = await dbLocal.cola_cierres
          .where('orden_id')
          .equals(ordenCerrando.id)
          .first()

        if (cierreExistente) {
          await dbLocal.cola_cierres.update(cierreExistente.local_id, cierrePendiente)
        } else {
          await dbLocal.cola_cierres.add(cierrePendiente)
        }
      }

      await dbLocal.ordenes_recibidas.update(ordenCerrando.id, {
        estado_orden: 'COMPLETADA'
      })
      await cargarDatosLocales()
      setOrdenCerrando(null)
      setNotasCierre('')
      setFotoCierreBase64(null)

      if (navigator.onLine) await cargarOrdenesDesdeNube()
      if (onSyncRequest) {
        try {
          await onSyncRequest()
        } catch (error) {
          console.error('Error al sincronizar después de cerrar la orden:', error)
          alert('La orden se cerró, pero no se pudo completar la sincronización.')
        }
      }
    } catch (error) {
      const mensaje = error?.message || String(error)
      console.error('Error al cerrar la orden:', mensaje)
      alert(`Error al cerrar la orden: ${mensaje}`)
    } finally {
      cierreEnCursoRef.current = false
      setCerrando(false)
    }
  }

  // Formatea el momento exacto en que el supervisor dio la orden (DD/MM/YYYY · HH:mm hrs)
  const formatearEmision = (isoString) => {
    if (!isoString) return 'Sin registro de hora'
    const fecha = new Date(isoString)
    if (Number.isNaN(fecha.getTime())) return isoString
    const dia = fecha.toLocaleDateString('es-CL', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    })
    const hora = fecha.toLocaleTimeString('es-CL', {
      hour: '2-digit',
      minute: '2-digit',
    })
    return `${dia} a las ${hora} hrs`
  }

  // Formatea el día para cuándo está programada la actividad (DD/MM/YYYY)
  const formatearFechaProgramada = (fechaStr) => {
    if (!fechaStr) return 'Ejecución inmediata'
    // Si viene como 'YYYY-MM-DD', separa manualmente para evitar desfase UTC
    const soloFecha = String(fechaStr).split('T')[0]
    const partes = soloFecha.split('-')
    if (partes.length === 3) {
      return `${partes[2]}/${partes[1]}/${partes[0]}`
    }
    return fechaStr
  }

  // Clasifica la prioridad operativa de cada orden (1 = Máxima urgencia)
  const obtenerInfoPrioridad = (orden) => {
    const tipo = String(orden.tipo_mantenimiento || orden.tipo || orden.tipo_sugerido || '').toLowerCase()
    const urgencia = String(orden.prioridad || orden.urgencia || '').toLowerCase()

    if (
      tipo.includes('correctivo') ||
      tipo.includes('corr') ||
      tipo.includes('falla') ||
      urgencia === 'urgente' ||
      urgencia === 'alta' ||
      urgencia === 'critica'
    ) {
      return {
        nivel: 1,
        esCorrectivo: true,
        etiqueta: 'PRIORIDAD 1 · CORRECTIVO (MÁQUINA DETENIDA)',
      }
    }

    if (tipo.includes('predictivo') || tipo.includes('aviso') || urgencia === 'media') {
      return {
        nivel: 2,
        esCorrectivo: false,
        etiqueta: 'PRIORIDAD 2 · AVISO TÉCNICO',
      }
    }

    return {
      nivel: 3,
      esCorrectivo: false,
      etiqueta: 'PRIORIDAD 3 · MANTENIMIENTO PROGRAMADO',
    }
  }

  // Ordena por prioridad, fecha programada más próxima y emisión más reciente
  const ordenesPriorizadas = [...(ordenes || [])].sort((a, b) => {
    const prioA = obtenerInfoPrioridad(a).nivel
    const prioB = obtenerInfoPrioridad(b).nivel
    if (prioA !== prioB) return prioA - prioB

    const fechaA = String(a.fecha_programada || a.fecha_sugerida || '9999-12-31')
    const fechaB = String(b.fecha_programada || b.fecha_sugerida || '9999-12-31')
    if (fechaA !== fechaB) return fechaA.localeCompare(fechaB)

    const emisionA = new Date(a.fecha_emision || a.created_at || 0).getTime()
    const emisionB = new Date(b.fecha_emision || b.created_at || 0).getTime()
    return emisionB - emisionA
  })

  return (
    <div className="space-y-4 pb-10">
      {/* CABECERA DEL OPERADOR Y NAVEGACIÓN */}
      <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs text-cyan-400 font-mono">{usuario.codigo_interno} · TURNO ACTIVO</p>
          <h2 className="text-lg font-bold text-white">{usuario.nombre_completo}</h2>
        </div>

        <div className="flex gap-2">
          <button
            onClick={() => setPestana('escaner')}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
              pestana === 'escaner'
                ? 'bg-cyan-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Nfc className="w-4 h-4" />
            Inspección / NFC
          </button>

          <button
            onClick={() => setPestana('ordenes')}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition relative ${
              pestana === 'ordenes'
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <ClipboardList className="w-4 h-4" />
            Órdenes Recibidas
            {ordenes.length > 0 && (
              <span className="ml-1 px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-bold">
                {ordenes.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {avisoExito && (
        <div className="bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 p-3.5 rounded-xl text-xs flex items-center justify-between">
          <span>{avisoExito}</span>
          <button onClick={() => setAvisoExito('')} className="underline ml-3 font-semibold">
            OK
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* PESTAÑA 1: ESCÁNER NFC + CHECKLIST DINÁMICO POR MÁQUINA               */}
      {/* ===================================================================== */}
      {pestana === 'escaner' && (
        <>
          {!equipoActivo ? (
            <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-6 text-center space-y-5">
              <div className="w-20 h-20 rounded-full bg-cyan-500/15 border-2 border-cyan-400 flex items-center justify-center mx-auto animate-pulse">
                <Nfc className="w-10 h-10 text-cyan-400" />
              </div>

              <div>
                <h3 className="text-lg font-bold text-white">Acerca el teléfono a la placa imantada</h3>
                <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
                  {nfcSoportado
                    ? mensajeNfc
                    : 'Navegador de escritorio detectado: usa el simulador NFC de abajo para probar cada máquina.'}
                </p>
              </div>

              {nfcSoportado && !nfcEscuchando && (
                <button
                  onClick={iniciarLectorNfc}
                  className="px-4 py-2.5 rounded-xl bg-cyan-500 text-slate-950 font-bold text-xs"
                >
                  Activar Antena NFC
                </button>
              )}

              {/* SIMULADOR DE ESCANEO NFC PARA PRUEBAS EN PC / PRESENTACIÓN */}
              <div className="pt-4 border-t border-slate-700/80 space-y-3">
                <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Simulador de Etiqueta NFC (Para pruebas en PC y demostración)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {equipos.map((eq) => (
                    <button
                      key={eq.codigo_equipo}
                      onClick={() => seleccionarEquipoPorCodigo(eq.codigo_equipo, 'NFC')}
                      className="p-2.5 rounded-xl bg-slate-800 hover:bg-cyan-500/20 border border-slate-700 hover:border-cyan-400 transition text-left"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-xs text-cyan-400">
                          {eq.codigo_equipo}
                        </span>
                        <span
                          className={`w-2 h-2 rounded-full ${
                            eq.estado_actual === 'DETENIDA POR FALLA'
                              ? 'bg-rose-500'
                              : eq.estado_actual === 'EN MARCHA'
                              ? 'bg-emerald-400'
                              : 'bg-slate-500'
                          }`}
                        />
                      </div>
                      <p className="text-[10px] text-slate-300 truncate mt-1">{eq.descripcion}</p>
                      <p className="text-[10px] font-mono text-slate-400 mt-0.5">
                        {eq.horometro_virtual || 0} hrs
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              {/* RESPALDO MANUAL PROTEGIDO POR PIN DE SUPERVISOR */}
              <div className="pt-2">
                <button
                  onClick={() => setMostrarModalPin(true)}
                  className="inline-flex items-center gap-1.5 text-xs text-amber-400 hover:text-amber-300 underline"
                >
                  <Lock className="w-3.5 h-3.5" />
                  ¿Placa NFC dañada? Ingreso manual (Requiere PIN Supervisor)
                </button>
              </div>
            </div>
          ) : (
            /* FICHA ACTIVA DE LA MÁQUINA ESCANEADA */
            <div className="space-y-4">
              {/* Tarjeta de identificación y Horómetro Virtual */}
              <div className="bg-[#1E293B] border border-cyan-500/50 rounded-2xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-mono font-bold text-sm">
                        {equipoActivo.codigo_equipo}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                        {equipoActivo.nivel_criticidad}
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono">
                        Vía {modoIngreso}
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-white mt-1">{equipoActivo.descripcion}</h3>
                    {equipoActivo.estado_actual === 'DETENIDA POR FALLA' && (
                      <div className="mt-2 p-2.5 rounded-xl bg-rose-500/20 border border-rose-500 text-rose-200 text-xs flex items-center gap-2">
                        <XOctagon className="w-4 h-4 text-rose-400 shrink-0" />
                        <span>
                          <strong>EQUIPO BLOQUEADO EN ROJO:</strong> Como mecánico puedes registrar avances, pero solo un Supervisor/Auditor (TPM 360°) puede liberar la máquina tras validar en terreno con fotografía.
                        </span>
                      </div>
                    )}
                  </div>

                  <button
                    onClick={() => setEquipoActivo(null)}
                    className="text-xs px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700"
                  >
                    Cambiar máquina
                  </button>
                </div>

                {/* Barra de Horómetro Virtual */}
                <div className="bg-slate-900/70 rounded-xl p-3 border border-slate-700/70">
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-slate-400 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-cyan-400" />
                      Horómetro Virtual Acumulado
                    </span>
                    <span className="font-mono font-bold text-white">
                      {equipoActivo.horometro_virtual || 0} / {equipoActivo.umbral_preventivo_hrs || 180} hrs
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-cyan-500 to-amber-400"
                      style={{
                        width: `${Math.min(
                          100,
                          ((equipoActivo.horometro_virtual || 0) /
                            (equipoActivo.umbral_preventivo_hrs || 180)) *
                            100
                        )}%`
                      }}
                    />
                  </div>
                </div>

                {/* Selector de Tipo de Registro */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  {['Checklist Diario', 'Preventivo', 'Lubricación', 'Correctivo (Falla)'].map((tipo) => (
                    <button
                      key={tipo}
                      onClick={() => setTipoRegistro(tipo)}
                      className={`py-2 px-2 rounded-xl text-xs font-semibold border transition ${
                        tipoRegistro === tipo
                          ? tipo === 'Correctivo (Falla)'
                            ? 'bg-rose-500/20 border-rose-500 text-rose-300'
                            : 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                          : 'bg-slate-800/60 border-slate-700 text-slate-400'
                      }`}
                    >
                      {tipo}
                    </button>
                  ))}
                </div>
              </div>

              {/* CHECKLIST DIARIO DIFERENCIADO POR FAMILIA ("OK / OBS / FALLA") */}
              {tipoRegistro === 'Checklist Diario' && (
                <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-white">
                      Pauta Específica · Familia {equipoActivo.familia}
                    </h4>
                    <span className="text-[11px] text-slate-400">Marca cada punto</span>
                  </div>

                  <div className="space-y-2.5">
                    {preguntasChecklist.map((item) => {
                      const estadoItem = respuestas[item.id] || 'OK'
                      return (
                        <div
                          key={item.id}
                          className="p-3 rounded-xl bg-slate-900/80 border border-slate-700/80 space-y-2.5"
                        >
                          <div>
                            <p className="text-xs font-semibold text-white">
                              {item.orden}. {item.punto_inspeccion}
                            </p>
                            <p className="text-[11px] text-slate-400">{item.criterio_tecnico}</p>
                          </div>

                          <div className="grid grid-cols-3 gap-2">
                            <button
                              type="button"
                              onClick={() => setRespuestas({ ...respuestas, [item.id]: 'OK' })}
                              className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 border transition ${
                                estadoItem === 'OK'
                                  ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                                  : 'bg-slate-800 text-slate-400 border-slate-700'
                              }`}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" /> OK
                            </button>

                            <button
                              type="button"
                              onClick={() => setRespuestas({ ...respuestas, [item.id]: 'OBS' })}
                              className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 border transition ${
                                estadoItem === 'OBS'
                                  ? 'bg-amber-400 text-slate-950 border-amber-300'
                                  : 'bg-slate-800 text-slate-400 border-slate-700'
                              }`}
                            >
                              <AlertTriangle className="w-3.5 h-3.5" /> OBS
                            </button>

                            <button
                              type="button"
                              onClick={() => setRespuestas({ ...respuestas, [item.id]: 'FALLA' })}
                              className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 border transition ${
                                estadoItem === 'FALLA'
                                  ? 'bg-rose-500 text-white border-rose-400'
                                  : 'bg-slate-800 text-slate-400 border-slate-700'
                              }`}
                            >
                              <XOctagon className="w-3.5 h-3.5" /> FALLA
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {/* Registro de horas trabajadas para Horómetro Virtual */}
                  <div className="pt-2 border-t border-slate-700/80 space-y-2">
                    <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                      <Play className="w-3.5 h-3.5 text-emerald-400" />
                      Conteo de Horas Máquina (Horómetro Virtual)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setModoHoras('TURNO_COMPLETO')}
                        className={`p-2.5 rounded-xl text-xs border text-left ${
                          modoHoras === 'TURNO_COMPLETO'
                            ? 'bg-emerald-500/15 border-emerald-500 text-emerald-300'
                            : 'bg-slate-800 border-slate-700 text-slate-400'
                        }`}
                      >
                        <p className="font-bold">Turno Estándar (+9 hrs)</p>
                        <p className="text-[10px] opacity-80">Descuenta minutos de parada</p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setModoHoras('PARCIAL')}
                        className={`p-2.5 rounded-xl text-xs border text-left ${
                          modoHoras === 'PARCIAL'
                            ? 'bg-cyan-500/15 border-cyan-500 text-cyan-300'
                            : 'bg-slate-800 border-slate-700 text-slate-400'
                        }`}
                      >
                        <p className="font-bold">Uso Parcial / Puntual</p>
                        <p className="text-[10px] opacity-80">Ingresar horas exactas de pieza</p>
                      </button>
                    </div>

                    {modoHoras === 'PARCIAL' && (
                      <div className="flex items-center gap-2 pt-1">
                        <span className="text-xs text-slate-400">Horas operadas hoy:</span>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max="24"
                          value={horasParciales}
                          onChange={(e) => setHorasParciales(e.target.value)}
                          className="w-24 bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* SUBSISTEMA, TIEMPOS Y EVIDENCIA FOTOGRÁFICA */}
              <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-4 space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Subsistema Evaluado / Afectado (Para Análisis Pareto)
                  </label>
                  <select
                    value={subsistema}
                    onChange={(e) => setSubsistema(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-xs text-white"
                  >
                    {SUBSISTEMAS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Tiempo Parada Total (min)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={tiempoParadaMin}
                      onChange={(e) => setTiempoParadaMin(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Tiempo Reparación Efectivo (min)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={tiempoReparacionMin}
                      onChange={(e) => setTiempoReparacionMin(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Observaciones Técnicas / Repuestos
                  </label>
                  <textarea
                    rows="2"
                    value={observaciones}
                    onChange={(e) => setObservaciones(e.target.value)}
                    placeholder="Ej. Fuga leve en racor hidráulico, nivel de taladrina rellenado..."
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                  />
                </div>

                {/* CAPTURA DE FOTOGRAFÍA */}
                <div className="space-y-2">
                  <label className="flex items-center justify-center gap-2 w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-dashed border-cyan-500/60 text-cyan-300 text-xs font-semibold cursor-pointer">
                    <Camera className="w-4 h-4" />
                    {fotoBase64 ? 'Cambiar Fotografía de Evidencia' : 'Tomar / Adjuntar Foto de Evidencia'}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => manejarCapturaFoto(e, false)}
                      className="hidden"
                    />
                  </label>

                  {fotoBase64 && (
                    <div className="relative w-32 h-24 rounded-xl overflow-hidden border border-slate-600">
                      <img src={fotoBase64} alt="Evidencia" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setFotoBase64(null)}
                        className="absolute top-1 right-1 p-1 rounded-full bg-rose-600 text-white"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={guardando}
                  onClick={enviarReporte}
                  className="w-full py-3.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 transition"
                >
                  <Send className="w-4 h-4" />
                  {guardando
                    ? 'Guardando...'
                    : enLinea
                    ? 'Enviar Reporte en Vivo'
                    : 'Guardar Offline (Subirá al reconectar)'}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* ===================================================================== */}
      {/* PESTAÑA 2: BANDEJA DE ÓRDENES ENVIADAS POR EL SUPERVISOR              */}
      {/* ===================================================================== */}
      {pestana === 'ordenes' && (
        <div className="space-y-3">
          {ordenes.length === 0 ? (
            <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-8 text-center text-slate-400 text-xs">
              No tienes órdenes de mantenimiento pendientes en este momento.
            </div>
          ) : (
            ordenesPriorizadas.map((orden) => {
              const prio = obtenerInfoPrioridad(orden)

              return (
                <div
                  key={orden.id}
                  className={`rounded-2xl p-4 transition-all ${
                    prio.esCorrectivo
                      ? 'bg-red-950/45 border-2 border-red-500/85 shadow-[0_0_24px_rgba(239,68,68,0.22)]'
                      : 'bg-slate-900/90 border border-slate-800'
                  }`}
                >
                  {/* FRANJA DE AVISO MUY IMPORTANTE SOLO PARA CORRECTIVO */}
                  {prio.esCorrectivo && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 mb-3 rounded-xl bg-red-600/25 border border-red-500/70">
                      <div className="flex items-center gap-2">
                        <span className="relative flex h-2.5 w-2.5 shrink-0">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500" />
                        </span>
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-red-200">
                          Aviso muy importante · Máquina detenida (Atención inmediata)
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-mono font-bold shrink-0">
                        URGENTE
                      </span>
                    </div>
                  )}

                  {/* ENCABEZADO DE MÁQUINA Y ETIQUETA DE PRIORIDAD */}
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2.5 py-1 rounded-lg font-mono text-xs font-extrabold ${
                          prio.esCorrectivo
                            ? 'bg-red-500/25 text-red-200 border border-red-400/50'
                            : 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                        }`}
                      >
                        {(orden.codigo_equipo || 'EQUIPO').split('—')[0].trim()}
                      </span>
                      <span className="text-xs font-semibold text-slate-300">
                        Subsistema: {orden.subsistema || orden.subsistema_objetivo || 'General'}
                      </span>
                    </div>

                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-mono font-bold uppercase ${
                        prio.esCorrectivo
                          ? 'bg-red-500/20 text-red-300 border border-red-500/50'
                          : prio.nivel === 2
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                            : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      }`}
                    >
                      {prio.etiqueta}
                    </span>
                  </div>

                  {/* BLOQUE DIFERENCIADO DE FECHAS: EMISIÓN VS. PROGRAMADA */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 my-3">
                    {/* 1. Cuándo el supervisor dio la orden */}
                    <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800">
                      <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                        Orden emitida por supervisión
                      </span>
                      <span className="block text-xs font-mono text-slate-200 mt-0.5">
                        {formatearEmision(orden.fecha_emision || orden.created_at)}
                      </span>
                      <span className="block text-[11px] text-slate-400 mt-0.5">
                        Por: {orden.emitido_por || orden.emitida_por || orden.supervisor || 'Supervisión MRM'}
                      </span>
                    </div>

                    {/* 2. Para qué día está programada */}
                    <div
                      className={`p-2.5 rounded-xl border ${
                        prio.esCorrectivo
                          ? 'bg-red-950/60 border-red-500/50'
                          : 'bg-cyan-950/30 border-cyan-500/40'
                      }`}
                    >
                      <span
                        className={`block text-[10px] uppercase tracking-wider font-semibold ${
                          prio.esCorrectivo ? 'text-red-300' : 'text-cyan-300'
                        }`}
                      >
                        {prio.esCorrectivo ? 'Ejecución requerida el' : 'Programada para realizar el'}
                      </span>
                      <span className="block text-xs font-mono font-bold text-white mt-0.5">
                        {formatearFechaProgramada(
                          orden.fecha_programada || orden.fecha_sugerida || orden.fecha
                        )}
                      </span>
                      <span
                        className={`block text-[11px] mt-0.5 font-medium ${
                          prio.esCorrectivo ? 'text-red-200' : 'text-cyan-300/90'
                        }`}
                      >
                        Actividad: {orden.tipo_mantenimiento || orden.tipo || 'Mantenimiento'}
                      </span>
                    </div>
                  </div>

                  {/* MOTIVO TÉCNICO */}
                  <div className="text-xs text-slate-200 bg-slate-950/60 border border-slate-800/80 rounded-xl p-3 mb-3">
                    <strong className="text-slate-400">Detalle técnico:</strong>{' '}
                    {orden.razones_tecnicas ||
                      orden.motivo_tecnico ||
                      orden.motivo ||
                      orden.descripcion ||
                      'Sin detalle técnico registrado'}
                  </div>

                  <button
                    onClick={() => setOrdenCerrando(orden)}
                    className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    Registrar Ejecución y Cerrar Orden
                  </button>
                </div>
              )
            })
          )}
        </div>
      )}

      {/* MODAL PIN SUPERVISOR PARA INGRESO MANUAL SIN NFC */}
      {mostrarModalPin && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center p-4 z-50">
          <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-5 max-w-xs w-full space-y-4">
            <h4 className="font-bold text-white text-sm">Desbloqueo Manual de Emergencia</h4>
            <p className="text-xs text-slate-400">
              Selecciona la máquina e ingresa el PIN de un supervisor para registrar sin placa NFC.
            </p>

            <select
              value={equipoManualPre}
              onChange={(e) => setEquipoManualPre(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            >
              {equipos.map((eq) => (
                <option key={eq.codigo_equipo} value={eq.codigo_equipo}>
                  {eq.codigo_equipo} — {eq.descripcion}
                </option>
              ))}
            </select>

            <input
              type="password"
              maxLength={4}
              placeholder="PIN Supervisor (4 dígitos)"
              value={pinSup}
              onChange={(e) => setPinSup(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-center font-mono text-white tracking-widest"
            />

            {errorPinSup && <p className="text-xs text-rose-400 text-center">{errorPinSup}</p>}

            <div className="flex gap-2">
              <button
                onClick={() => {
                  setMostrarModalPin(false)
                  setErrorPinSup('')
                }}
                className="flex-1 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs"
              >
                Cancelar
              </button>
              <button
                onClick={confirmarIngresoManual}
                className="flex-1 py-2 rounded-xl bg-amber-500 text-slate-950 font-bold text-xs"
              >
                Desbloquear
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CIERRE DE ORDEN PROGRAMADA */}
      {ordenCerrando && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center p-4 z-50">
          <div className="bg-[#1E293B] border border-slate-700 rounded-2xl p-5 max-w-sm w-full space-y-4">
            <h4 className="font-bold text-white text-sm">
              Cerrar Orden · {ordenCerrando.codigo_equipo}
            </h4>
            <textarea
              rows="3"
              placeholder="Describe el trabajo realizado y repuestos utilizados..."
              value={notasCierre}
              onChange={(e) => setNotasCierre(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-xl p-2.5 text-xs text-white"
            />

            <label className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl bg-slate-800 border border-dashed border-emerald-500/60 text-emerald-300 text-xs cursor-pointer">
              <Camera className="w-4 h-4" />
              {fotoCierreBase64 ? 'Foto de cierre lista' : 'Adjuntar Foto de Trabajo Terminado'}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => manejarCapturaFoto(e, true)}
                className="hidden"
              />
            </label>

            <div className="flex gap-2">
              <button
                disabled={cerrando}
                onClick={() => setOrdenCerrando(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-xs"
              >
                Cancelar
              </button>
              <button
                disabled={cerrando}
                onClick={completarOrden}
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs"
              >
                {cerrando ? 'Cerrando...' : 'Confirmar Cierre'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}