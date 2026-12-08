/**
 * @file
 * A plugin for Leaflet maps.
 *
 * Indicia, the OPAL Online Recording Toolkit.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * any later version.
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see http://www.gnu.org/licenses/gpl.html.
 *
 * @license http://www.gnu.org/licenses/gpl.html GPL 3.0
 * @link https://github.com/indicia-team/client_helpers
 */

/* eslint no-underscore-dangle: ["error", { "allow": ["_source"] }] */

/**
 * Output plugin for maps.
 */
(function leafletMapPlugin() {
  'use strict';
  var $ = jQuery;

  /**
   * Place to store public methods.
   */
  var methods;

  /**
   * Declare default settings.
   */
  var defaults = {
    baseLayer: 'OpenStreetMap',
    baseLayerConfig: {
      'Open Street Map': {
        type: 'OpenStreetMap'
      },
      'Open Topo Map': {
        type: 'OpenTopoMap'
      }
    },
    cookies: true,
    initialBoundsSet: false,
    initialLat: 54.093409,
    initialLng: -2.89479,
    initialZoom: 5,
    selectedFeatureStyle: {
      color: '#FF0000',
      fillColor: '#FF0000',
    },
    userFilterLocationBoundaryStyle: {
      color: '#0b5ea8',
      weight: 2,
      opacity: 0.9,
      fillOpacity: 0,
      dashArray: '6 4'
    },
    userFilterSearchAreaStyle: {
      color: '#a83900',
      weight: 2,
      opacity: 0.9,
      fillOpacity: 0,
      dashArray: '3 6'
    },
    permissionFilterLocationBoundaryStyle: {
      color: '#5a2ca0',
      weight: 2,
      opacity: 0.9,
      fillOpacity: 0,
      dashArray: '8 4'
    },
    permissionFilterSearchAreaStyle: {
      color: '#7a3a00',
      weight: 2,
      opacity: 0.9,
      fillOpacity: 0,
      dashArray: '2 4'
    },
    tools: [
      'baseLayers',
      'overlayLayers',
      // Following are disabled by default.
      // 'dataLayerOpacity',
      // 'gridSquareSize',
      // 'impreciseMapRefHandling',
    ],
  };

  /**
   * Finds the list of layer IDs that use a given source id for population.
   */
  function getLayerIdsForSource(el, sourceId) {
    var layerIds = [];
    $.each(el.settings.layerConfig, function eachLayer(layerId, cfg) {
      if (cfg.source === sourceId) {
        layerIds.push(layerId);
      }
    });
    return layerIds;
  }

  /**
   * Finds the list of layers that use a given source id for population.
   */
  function getLayersForSource(el, sourceId) {
    var layers = [];
    $.each(el.settings.layerConfig, function eachLayer(layerId, cfg) {
      if (cfg.source === sourceId) {
        layers.push(el.outputLayers[layerId]);
      }
    });
    return layers;
  }

  /**
   * When reporting on a filter boundary, add filter to limit coord precision.
   *
   * So that very imprecise records are excluded if much bigger than the
   * reporting polygon.
   */
  function addPrecisionFilterForReportBoundary(bounds) {
    const proj4326 = new Proj4js.Proj('EPSG:4326');
    // Web mercator good enough for rough size estimate in metres. Using 900913
    // as 3857 broken in our copy of proj4.js.
    const projWebMercator = new Proj4js.Proj('EPSG:900913');
    // Find the diagonal of the bounding box.
    const cornerNE = new Proj4js.Point(bounds.getEast(), bounds.getNorth());
    const cornerSW = new Proj4js.Point(bounds.getWest(), bounds.getSouth  ());
    // Transform to Web Mercator.
    const cornerNEWM = Proj4js.transform(proj4326, projWebMercator, cornerNE);
    const cornerSWWM = Proj4js.transform(proj4326, projWebMercator, cornerSW);
    // Find the smallest dimension west->east or south-north.
    const minDimension = Math.min(cornerNEWM.y - cornerSWWM.y, cornerNEWM.x - cornerSWWM.x);
    // Double it to define a limit on the range of coordinate imprecisions, so
    // records that are not likely to be in or near the boundary are excluded.
    const maxImprecision = Math.round(minDimension * 2);
    $('body').append('<input class="es-filter-param" type="hidden" data-es-bool-clause="must" data-es-query-type="query_string" value="location.coordinate_uncertainty_in_meters:[* TO ' + maxImprecision + ']" />');
  }

  /**
   * Convert an ES geohash to a WKT polygon.
   */
  function geohashToWkt(geohash) {
    var minLat =  -90;
    var maxLat =  90;
    var minLon = -180;
    var maxLon = 180;
    var shift;
    var isForMin;
    var isForLon = true;
    var centreLon;
    var centreLat;
    var mask;
    // The geohash alphabet.
    const ghs32 = '0123456789bcdefghjkmnpqrstuvwxyz';
    for (var i = 0; i < geohash.length; i++) {
      const chr = geohash.charAt(i);
      const idx = ghs32.indexOf(chr);
      if (idx === -1) {
        throw new Error('Invalid character in geohash');
      }
      for (shift = 4; shift >= 0; shift--) {
        // Test bit at position shift. If 1, then for min, else for max.
        mask = 1 << shift;
        isForMin = idx & mask;
        // Bits extracted from characters toggle between x & y.
        if (isForLon) {
          centreLon = (minLon + maxLon) / 2;
          if (isForMin) {
            minLon = centreLon;
          } else {
            maxLon = centreLon;
          }
        } else {
          centreLat = (minLat + maxLat) / 2;
          if (isForMin) {
            minLat = centreLat;
          } else {
            maxLat = centreLat;
          }
        }
        isForLon = !isForLon;
      }
    }
    return 'POLYGON((' + minLon + ' ' + minLat + ',' + maxLon + ' ' + minLat + ', ' + maxLon + ' ' + maxLat + ', ' + minLon + ' ' + maxLat + ', ' + minLon + ' ' + minLat + '))';
  }

  /**
   * Add a feature to the map (marker, circle etc).
   *
   * @param string geom
   *   Well Known Text for the geometry.
   * @param int metric
   *   Metric to display for the feature (e.g. records count for a grid square)
   *   - maxes out at 20,000.
   * @param float fillOpacity
   *   Default fillOpacity, unless overridden by fillOpacity=metric in config
   *   options. Defaults to 0.5
   * @param bool hide
   *   If set to true, then the feature is temporarily hidden by setting
   *   opacity to 0.
   * @param string filterField
   *   Optional field for filter to apply if this feature selected.
   * @param string filterValue
   *   Optional value for filter to apply if this feature selected.
   * @param string label
   *   Optional label for a tooltip to be added to the feature.
   */
  function addFeature(el, sourceId, location, geom, metric, fillOpacity, hide, filterField, filterValue, label, geohash) {
    var layerIds = getLayerIdsForSource(el, sourceId);
    var circle;
    var config;
    var wkt;
    var sourceSettings = indiciaData.esSourceObjects[sourceId].settings;
    var size = {};
    const savedOpacityCookieValue = indiciaFns.cookie('leafletMapDataLayerOpacity');
    let defaultFillOpacity = fillOpacity === null || typeof fillOpacity === "undefined" ? 0.5 : fillOpacity;
    // Read square size user setting cookie if it exists.
    const userSettingSqSize = el.settings.tools.gridSquareSize ? el.settings.tools. indiciaFns.cookie('leafletMapGridSquareSize') : null;
    $.each(layerIds, function eachLayer() {
      var layerId = this;
      var layerConfig = el.settings.layerConfig[layerId];
      var mapObject;
      config = {
        type: typeof layerConfig.type === 'undefined' ? 'marker' : layerConfig.type,
        options: {}
      };
      if (typeof layerConfig.style !== 'undefined') {
        $.extend(config.options, layerConfig.style);
      }
      if (geom && sourceSettings.showGeomsAsTooClose) {
        config.type = 'geom';
        // If showing geoms as zoomed in, switch off any metric based on the aggregation count.
        $.each(config.options, function(key, value) {
          if (value === 'metric') {
            delete config.options[key];
          }
        });
      }
      if (config.type === 'circle' || config.type === 'square' || config.type === 'geom') {
        config.options = $.extend({
          radius: 'metric',
          fillOpacity: defaultFillOpacity,
        }, config.options);
        // Config.options.size will contain square size option if defined in
        // layer config at this point.
        if (userSettingSqSize) {
          // User setting on tools popup always takes precedence.
          config.options.size = userSettingSqSize;
        } else if (!config.options.size && sourceSettings.mapGridSquareSize) {
          // Use source square size only if not otherwise specified.
          config.options.size = sourceSettings.mapGridSquareSize;
        }
        if (config.options.size === 'autoGridSquareSize') {
          // Calculate according to map zoom.
          config.options.size = $(el).idcLeafletMap('getAutoSquareSize');
        }
        // If outputting a geohash as geometry (not heat), calculate the geohash rectangle.
        if (sourceSettings.mode === 'mapGeoHash' && (config.type === 'geom' || config.type === 'square') && geohash) {
          geom = geohashToWkt(geohash.toLowerCase());
          config.type = 'geom';
        }
         // If size is auto, override it.
        indiciaFns.findAndSetValue(config.options, 'size', $(el).idcLeafletMap('getAutoSquareSize'), 'autoGridSquareSize');
        // Apply metric to any options that are supposed to use it.
        config.options.metric = metric;
        $.each(config.options, function eachOption(key, value) {
          if (value === 'metric') {
            if (key === 'fillOpacity') {
              // Set a fill opacity - 20000 is max metric.
              config.options.fillOpacity = metric / 20000;
            } else {
              config.options[key] = metric;
            }
          }
        });
        if (config.options.size) {
          config.options.radius = config.options.size / 2;
          delete config.options.size;
        }
      }
      // Store type so available in feature details.
      config.options.type = config.type;
      config.options.className = 'data-' + config.type;
      config.options.layerId = layerId;
      // Store filter data to apply if feature clicked on.
      if (filterField && filterValue) {
        config.options.filterField = filterField;
        config.options.filterValue = filterValue;
      }
      if (config.type === 'geom') {
        if (geom.indexOf('POINT') === 0) {
          config.type = 'circle';
          config.options.radius = 5;
          size.relativeVisual = config.options.radius * Math.pow(10, el.map.getZoom());
          config.options.weight = Math.max(2, 19 - Math.floor(Math.log10(size.relativeVisual)));
        }
      }

      switch (config.type) {
        // Circle markers on layer.
        case 'circle':
          mapObject = L.circle(location, config.options);
          break;
        // Leaflet.heat powered heat maps. Note these can't be labelled.
        case 'heat':
          el.outputLayers[this].addLatLng([location.lat, location.lon, metric]);
          break;
        case 'square':
          // @todo - properly projected squares. These are just the bounding box of circles.
          // Use a temporary circle to get correct size.
          circle = L.circle(location, config.options).addTo(el.map);
          mapObject = L.rectangle(circle.getBounds(), config.options);
          circle.removeFrom(el.map);
          break;
        case 'geom':
          wkt = new Wkt.Wkt();
          wkt.read(geom);
          mapObject = wkt.toObject(config.options);
          if (!config.options.weight) {
            // Default weight used to "thicken" small objects when zoomed out.
            size.x = mapObject.getBounds().getEast() - mapObject.getBounds().getWest();
            size.y = mapObject.getBounds().getNorth() - mapObject.getBounds().getSouth();
            size.viewportX = el.map.getBounds().getEast() - el.map.getBounds().getWest();
            size.viewportY = el.map.getBounds().getNorth() - el.map.getBounds().getSouth();
            // Weight at least 1, calculated based on ratio of map viewport area to object area.
            mapObject.options.weight = Math.max(1, Math.round(Math.log10((size.viewportX * size.viewportY) / (size.x * size.y * 100))));
          }
          break;
        // Default layer type is markers.
        default:
          mapObject = L.marker(location, config.options);
      }
      if (typeof mapObject !== 'undefined') {
        if (mapObject.options.fillOpacity) {
          const opacitySetting = savedOpacityCookieValue ? savedOpacityCookieValue : 0.2;
          // Combine the opacity setting from the tools popup with the opacity
          // implied by the data value.
          const calculatedOpacity = indiciaFns.calculateFeatureOpacity(opacitySetting, mapObject.options.fillOpacity);
          mapObject.options.origFillOpacity = mapObject.options.fillOpacity;
          mapObject.options.fillOpacity = hide ? 0 : calculatedOpacity;
          mapObject.options.hidden = hide;
          // Stroke opacity also set, but on a scale of 0.3 to 1 so it never
          // completely disappears and reaches 1 roughly half way along scale.
          mapObject.options.opacity = hide ? 0 : Math.min(1, 0.3 + calculatedOpacity * 1.5);
        }
        el.outputLayers[this].addLayer(mapObject);
        if (layerConfig.labels && label) {
          layerConfig.labels === 'permanent' ? mapObject.bindTooltip(label, {permanent: true}) : mapObject.bindTooltip(label);
        }
      }
    });
  }

  /**
   * Thicken the borders of selected features when zoomed out to aid visibility.
   */
  function ensureFeatureClear(el, feature) {
    var style;
    if (typeof feature.setStyle !== 'undefined') {
      style = $.extend({}, el.settings.selectedFeatureStyle);
      if (!style.weight) {
        var diagonalPixels = el.map.latLngToLayerPoint(feature.getBounds().getNorthEast()).distanceTo(el.map.latLngToLayerPoint(feature.getBounds().getSouthWest()));
        // Weight increased if the diagonal size of the feature too small to easily see.
        style.weight = Math.max((30 - diagonalPixels) / 2, 1);
      }
      if (!style.opacity) {
        style.opacity = Math.min(1, Math.max(0.6, el.map.getZoom() / 18));
      }
      feature.setStyle(style);
    }
  }

  /**
   * Converts a geom to a feature object with the supplied style.
   *
   * Returns an obj with 2 properties, obj - the feature, and type - the
   * geometry type. Uncertainty is in metres which will cause points to
   * render as circles.
   */
  function getFeatureFromGeom(geom, uncertainty, style) {
    var wkt = new Wkt.Wkt();
    var objStyle = {
      color: '#0000FF',
      opacity: 1.0,
      fillColor: '#0000FF',
      fillOpacity: 0.2
    };
    if (style) {
      $.extend(objStyle, style);
    }
    if (geom.substr(0, 6) === 'POINT(' && uncertainty > 1) {
      let lonLat = geom.substr(6, geom.length - 7).split(' ');
      objStyle.radius = uncertainty;
      return {
        obj: L.circle([lonLat[1], lonLat[0]], objStyle),
        type: 'circle',
      };
    }
    // @todo if uncertainty set and a point or bigger than the grid square, show blur circle.
    wkt.read(geom);
    return {
      obj: wkt.toObject(objStyle),
      type: wkt.type
    };
  }

  /**
   * Adds a Wkt geometry to the map.
   */
  function showFeatureWkt(el, geom, uncertainty, zoom, maxZoom, style) {
    var centre;
    var feature = getFeatureFromGeom(geom, uncertainty, style);
    feature.obj.addTo(el.map);
    centre = typeof feature.obj.getCenter === 'undefined' ? feature.obj.getLatLng() : feature.obj.getCenter();
    // Pan and zoom the map. Method differs for points vs polygons.
    if (!zoom) {
      el.map.panTo(centre);
    } else if (feature.type === 'polygon' || feature.type === 'multipolygon' || feature.type === 'circle') {
      el.map.fitBounds(feature.obj.getBounds(), { maxZoom: maxZoom });
    } else {
      // Incompatible geometry type so we guess the zoom.
      el.map.setView(centre, 11);
    }
    return feature.obj;
  }

  /**
   * Select a grid row pans, optionally zooms and adds a marker.
   */
  function rowSelected(el, tr, zoom) {
    var doc;
    var obj;
    if (el.mapState.selectedRowMarker) {
      el.mapState.selectedRowMarker.removeFrom(el.map);
    }
    el.mapState.selectedRowMarker = null;
    if (tr) {
      doc = JSON.parse($(tr).attr('data-doc-source'));
      if (doc.location) {
        obj = showFeatureWkt(el, doc.location.geom, parseInt(doc.location.coordinate_uncertainty_in_meters, 10), zoom, 11);
        ensureFeatureClear(el, obj);
        el.mapState.selectedRowMarker = obj;
        if (doc.location.input_sref !== doc.location.output_sref || doc.location.input_sref_system !== doc.location.output_sref_system) {
          // @todo Also show the output sref if different.
          // Can use warehouse sref request?
        }
      }
    }
  }

  /**
   * Allows map settings to be loaded from the browser cookies.
   *
   * Zoom, lat, long and selected base layer can all be remembered in cookies.
   */
  function loadSettingsFromCookies(el, cookieNames) {
    var val;
    var settings = {};
    $.each(cookieNames, function eachCookie() {
      val = indiciaFns.cookie(this + '-' + el.id);
      if (val !== null && val !== 'undefined') {
        settings[this] = val;
      }
    });
    return settings;
  }

  /**
   * Adds features to the map where using a geo_hash aggregation.
   */
  function mapGeoHashAggregation(el, response, sourceSettings) {
    var buckets = indiciaFns.findValue(response.aggregations, 'buckets');
    // Set a minimum of 10 for calculating opacity.
    var maxMetric = Math.sqrt(10);
    var maxCount = 10;
    if (typeof buckets !== 'undefined') {
      $.each(buckets, function eachBucket() {
        maxCount = Math.max(indiciaFns.findValue(this, 'count'), maxCount);
      });
      $.each(buckets, function eachBucket() {
        var location = indiciaFns.findValue(this, 'location');
        const count = indiciaFns.findValue(this, 'count');
        // On a scale of 0 to 20000 (the range allowed for metrics), we
        // want 20% to 70% opacity according to number of records.
        const metric = Math.round(Math.sqrt(count / maxCount) * 10000) + 4000;
        maxMetric = Math.max(metric, maxMetric);
        if (typeof location !== 'undefined') {
          addFeature(el, sourceSettings.id, location, null, metric, null, false, null, null, null, this.key);
        }
      });
    }
    getLayerIdsForSource(el, sourceSettings.id).forEach(function(layer) {
      $.each(el.callbacks.populateDataLayerEnd, function eachCallback() {
        this(el, 'aggregation', response, maxCount, maxMetric, layer);
      });
    });
  }

  /**
   * Adds features to the map where using a grid square aggregation.
   *
   * Grid square aggregations must aggregate on srid then one of the grid
   * square centre field values.
   */
  function mapGridSquareAggregation(el, response, sourceSettings) {
    var buckets = indiciaFns.findValue(response.aggregations, 'buckets');
    var subBuckets;
    // Set a minimum of 10 for calculating opacity.
    var maxMetric = Math.sqrt(10);
    var maxCount = 10;
    var filterField = $(el).idcLeafletMap('getAutoSquareField');
    if (typeof buckets !== 'undefined') {
      $.each(buckets, function eachBucket() {
        subBuckets = indiciaFns.findValue(this, 'buckets');
        if (typeof subBuckets !== 'undefined') {
          $.each(subBuckets, function eachSubBucket() {
            maxCount = Math.max(this.doc_count, maxCount);
          });
        }
      });
      $.each(buckets, function eachBucket() {
        subBuckets = indiciaFns.findValue(this, 'buckets');
        if (typeof subBuckets !== 'undefined') {
          $.each(subBuckets, function eachSubBucket() {
            var coords;
            var metric;
            if (this.key && this.key.match(/\-?\d+\.\d+ \-?\d+\.\d+/)) {
              coords = this.key.split(' ');
              // On a scale of 0 to 20000 (the range allowed for metrics), we
              // want 20% to 70% opacity according to number of records.
              metric = Math.round(Math.sqrt(this.doc_count / maxCount) * 10000) + 4000;
              maxMetric = Math.max(metric, maxMetric);
              if (typeof location !== 'undefined') {
                addFeature(el, sourceSettings.id, { lat: coords[1], lon: coords[0] }, null, metric, null, false, filterField, this.key);
              }
            }
          });
        }
      });
      getLayerIdsForSource(el, sourceSettings.id).forEach(function(layer) {
        $.each(el.callbacks.populateDataLayerEnd, function eachCallback() {
          this(el, 'aggregation', response, maxCount, maxMetric, layer);
        });
      });
    }
  }

  /**
   * If using auto-sized grids, size of the grid recommended for current map zoom.
   *
   * Value in km.
   */
  function autoGridSquareKms(el) {
    var zoom = el.map.getZoom();
    var kms;
    if (zoom > 10) {
      kms = 1;
    } else if (zoom > 8) {
      kms = 2;
    }
    else {
      kms = 10;
    }
    if (el.settings.maxSqSizeKms) {
      kms = Math.min(kms, el.settings.maxSqSizeKms);
    }
    if (el.settings.minSqSizeKms) {
      kms = Math.max(kms, el.settings.minSqSizeKms);
    }
    return kms;
  }

  /**
   * Returns true if a layer should be enabled when the page loads.
   */
  function layerEnabled(el, id, layerConfig) {
    var layerState;
    if (el.settings.layerState && !layerConfig.forceEnabled) {
      layerState = JSON.parse(el.settings.layerState);
      if (layerState[id]) {
        return layerState[id].enabled;
      }
    }
    // Revert to default in layer config.
    if (layerConfig.forceEnabled) {
      return true;
    } else if (layerConfig.enabled === 'undefined') {
      return true;
    } else {
      return layerConfig.enabled;
    }
  }

  /**
   * Event handler for layer enabling.
   *
   * * Populates the associated datasource.
   * * Ensures new state reflected in cookie.
   */
  function onAddLayer(el, layer, id) {
    var layerState;
    // Enabling a layer - need to repopulate the source so it gets data.
    if (indiciaData.esSourceObjects[el.settings.layerConfig[id].source]) {
      indiciaData.esSourceObjects[el.settings.layerConfig[id].source].populate();
    }
    if (el.settings.cookies) {
      layerState = indiciaFns.cookie('layerState-' + el.id);
      if (layerState) {
        layerState = JSON.parse(layerState);
      } else {
        layerState = {};
      }
      layerState[id] = { enabled: true };
      indiciaFns.cookie('layerState-' + el.id, JSON.stringify(layerState), { expires: 3650 });
    }
  }

  /**
   * Event handler for layer disabling.
   *
   * Ensures new state reflected in cookie.
   */
  function onRemoveLayer(el, id) {
    var layerState;
    if (el.settings.cookies) {
      layerState = indiciaFns.cookie('layerState-' + el.id);
      if (layerState) {
        layerState = JSON.parse(layerState);
      } else {
        layerState = {};
      }
      layerState[id] = { enabled: false };
      indiciaFns.cookie('layerState-' + el.id, JSON.stringify(layerState), { expires: 3650 });
    }
  }

  /**
   * Build attribution text from ArcGIS service metadata response.
   */
  function getArcGisAttributionFromMetadata(data, fallbackAttribution) {
    var parts = [];
    var deduped = [];
    if (data && data.copyrightText) {
      parts.push(String(data.copyrightText).trim());
    }
    if (data && data.documentInfo && data.documentInfo.Credits) {
      parts.push(String(data.documentInfo.Credits).trim());
    }
    $.each(parts, function eachPart() {
      if (this && $.inArray(this, deduped) === -1) {
        deduped.push(this);
      }
    });
    return deduped.length > 0 ? deduped.join(' | ') : fallbackAttribution;
  }

  /**
   * Updates a Leaflet tile layer attribution from ArcGIS service metadata.
   *
   * Fetches {serviceUrl}?f=pjson, with JSONP fallback for older CORS cases.
   * Runs when the layer is added to a map so attribution control can refresh.
   */
  function applyArcGisServiceAttribution(layer, serviceUrl, fallbackAttribution) {
    var requestUrl;

    function setAttribution(data) {
      var attribution = getArcGisAttributionFromMetadata(data, fallbackAttribution);
      if (!attribution || attribution === layer.options.attribution) {
        return;
      }
      if (layer._map && layer._map.attributionControl && layer.options.attribution) {
        layer._map.attributionControl.removeAttribution(layer.options.attribution);
      }
      layer.options.attribution = attribution;
      if (layer._map && layer._map.attributionControl) {
        layer._map.attributionControl.addAttribution(attribution);
      }
    }

    if (!layer || !serviceUrl) {
      return;
    }
    requestUrl = serviceUrl.replace(/\/$/, '') + '?f=pjson';
    $.ajax({
      url: requestUrl,
      dataType: 'json'
    })
      .done(function onDone(data) {
        setAttribution(data);
      })
      .fail(function onFail() {
        $.ajax({
          url: requestUrl + '&callback=?',
          dataType: 'jsonp'
        }).done(function onJsonpDone(data) {
          setAttribution(data);
        });
      });
  }

  /**
   * Build the list of base map layers.
   */
  function getBaseMaps(el) {
    var baseLayers = {};
    var subType;
    var wmsOptions;
    $.each(el.settings.baseLayerConfig, function eachLayer(title) {
      if (this.type === 'OpenStreetMap') {
        baseLayers[title] = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        });
      } else if (this.type === 'OpenTopoMap') {
        baseLayers[title] = L.tileLayer('https://tile.opentopomap.org/{z}/{x}/{y}.png', {
          maxZoom: 17,
          attribution: 'Map data: &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, ' +
            '<a href="http://viewfinderpanoramas.org">SRTM</a> | Map style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> ' +
            '(<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA</a>)'
        });
      } else if (this.type === 'EsriWorldImagery') {
        // Esri World Imagery tiled map service.
        // sourceUrl can be overridden in baseLayerConfig entry if required.
        const sourceUrl = this.config && this.config.sourceUrl
          ? this.config.sourceUrl
          : 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
        // serviceUrl points at the ArcGIS MapServer endpoint used for metadata
        // lookups (e.g. ?f=pjson for up-to-date service credits).
        const serviceUrl = this.config && this.config.serviceUrl
          ? this.config.serviceUrl
          : sourceUrl.replace(/\/tile\/\{z\}\/\{y\}\/\{x\}$/, '');
        // Attribution text from Esri service credits, with optional override.
        const attribution = this.config && this.config.attribution
          ? this.config.attribution
          : 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community';
        baseLayers[title] = L.tileLayer(sourceUrl, {
          maxZoom: 20,
          attribution: attribution
        });
        // Replace fallback attribution with service-provided attribution when
        // metadata is available.
        baseLayers[title].on('add', function onAddEsriLayer() {
          applyArcGisServiceAttribution(this, serviceUrl, attribution);
        });
      } else if (this.type === 'Google') {
        subType = this.config && this.config.subType;
        if ($.inArray(subType, ['roadmap', 'satellite', 'terrain', 'hybrid']) === -1) {
          indiciaFns.controlFail(el, 'Unknown Google layer subtype ' + subType);
        }
        baseLayers[title] = L.gridLayer.googleMutant({
          type: subType
        });
      } else if (this.type === 'WMS') {
        wmsOptions = {
          format: 'image/png'
        };
        if (typeof this.config.wmsOptions !== 'undefined') {
          $.extend(wmsOptions, this.config.wmsOptions);
        }
        baseLayers[title] = L.tileLayer.wms(this.config.sourceUrl, wmsOptions);
      } else {
        indiciaFns.controlFail(el, 'Unknown baseLayerConfig type ' + this.type);
      }
    });
    return baseLayers;
  }

  /**
   * Find if a point is inside a polygon (grid square).
   */
  function pointInPolygon(latlng, polygon) {
    // from https://github.com/substack/point-in-polygon
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      let xi = polygon[i][0];
      let yi = polygon[i][1];
      let xj = polygon[j][0];
      let yj = polygon[j][1];
      let intersect = ((yi > latlng.lat) !== (yj > latlng.lat)) &&
                      (latlng.lng < (xj - xi) * (latlng.lat - yi) / (yj - yi) + xi);
      if (intersect) {
        inside = !inside;
      }
    }
    return inside;
  }

  /**
   * Obtain an array of filter values to retrieve all feature data under a click point.
   *
   * Returns filter value list (e.g. the record ID, or the grid square centre
   * if aggregated) for all features under a click point. Allows an associated
   * dataGrid to be re-populated applying this filter to show the clicked
   * features.
   */
  function getFilterForClickedPoint(map, latlng, filterField) {
    const clickBounds = L.latLngBounds(latlng, latlng);
    let filterValues = [];
    $.each(map._layers, function() {
      const feature = this;
      var bounds;
      if (feature.getBounds) {
        bounds = feature.getBounds();
      } // What to do about points?
      else if (feature._latlng) {
        bounds = L.latLngBounds(feature._latlng, feature._latlng);
      }
      if (!feature.options.hide && feature.options.filterField && feature.options.filterField === filterField && bounds && bounds._northEast && clickBounds.intersects(bounds)) {
        // Intersects is using the outer bounding box of the square which is
        // only rough as square may be at an angle. So do an accurate point in
        // polygon test to confirm.
        if (!feature.getBounds || feature.toGeoJSON().geometry.type === 'Point' || pointInPolygon(latlng, feature.toGeoJSON().geometry.coordinates[0])) {
          filterValues.push(feature.options.filterValue);
        }
      }
    });
    return filterValues;
  }

  /**
   * Removes any previously selected grid square's selection style.
   */
  function deselectGridSquare(el) {
    if (el.mapState.selectedGridSquare) {
      el.mapState.selectedGridSquare.setStyle({
        color: el.settings.layerConfig[el.mapState.selectedGridSquare.options.layerId].style.color,
        fillColor: el.settings.layerConfig[el.mapState.selectedGridSquare.options.layerId].style.fillColor
      });
      el.mapState.selectedGridSquare = null;
    }
  }

  /**
   * Adds tool controls to the map.
   */
  function addTools(el, baseLayers, overlays) {
    const baseLayersInTool = el.settings.tools.indexOf('baseLayers') === -1 ? {} : baseLayers;
    const overlaysInTool = el.settings.tools.indexOf('overlayLayers') === -1 ? {} : overlays;
    if (Object.keys(baseLayersInTool).length + Object.keys(overlaysInTool).length > 0) {
      const layersControl = L.control.layers(baseLayersInTool, overlaysInTool);
      layersControl.addTo(el.map);
    }
    // Add the tools control if requested.
    const availableTools = ['dataLayerOpacity', 'gridSquareSize', 'impreciseMapRefHandling'];
    const enabledTools = el.settings.tools.filter(tool => availableTools.includes(tool));
    if (enabledTools.length) {
      const toolsControl = new idcLeafletTools({
        mapEl: el,
        tools: enabledTools
      });
      toolsControl.addTo(el.map);
    }
  }

  /**
   * Declare public methods.
   */
  methods = {
    /**
     * Initialise the idcLeafletMap plugin.
     *
     * @param array options
     */
    init: function init(options) {
      var el = this;
      var baseMaps;
      var overlays = {};
      el.outputLayers = {};

      indiciaFns.registerOutputPluginClass('idcLeafletMap');
      el.settings = $.extend({}, defaults);
      // Keep callbacks and transient map interaction state with this map.
      el.callbacks = {
        move: [],
        moveStart: [],
        moveEnd: [],
        zoomEnd: [],
        itemSelect: [],
        populateDataLayerEnd: [],
        dataLayerStyleChange: []
      };
      /**
       * State for features and temporary filters owned by this map instance.
       *
       * selectedRowMarker highlights the selected row in a linked output
       * control. managedFeatures stores named features added through the
       * public showFeature method. selectedGridSquare tracks a temporary grid
       * square filter, while sourcesToReloadOnMapClick records the sources to
       * restore when that filter is cleared. justClickedOnFeature prevents the
       * map click handler from clearing a feature filter immediately after it
       * is applied.
       */
      el.mapState = {
        selectedRowMarker: null,
        managedFeatures: {},
        selectedGridSquare: null,
        sourcesToReloadOnMapClick: [],
        justClickedOnFeature: false
      };
      // Apply settings passed in the HTML data-* attribute.
      if (typeof $(el).attr('data-idc-config') !== 'undefined') {
        $.extend(el.settings, JSON.parse($(el).attr('data-idc-config')));
      }
      // Map embeds linked sources in layerConfig. Need to add them to settings
      // in their own right so that maps can be treated same as other data
      // consumers.
      el.settings.source = {};
      $.each(el.settings.layerConfig, function eachLayer() {
        if (this.type !== 'WMS') {
          el.settings.source[this.source] = typeof this.title === 'undefined' ? this.source : this.title;
        }
      });
      // Apply settings passed to the constructor.
      if (typeof options !== 'undefined') {
        $.extend(el.settings, options);
      }
      // Store initial viewport as configured, before being affected by cookies.
      el.settings.configuredLat = el.settings.initialLat;
      el.settings.configuredLng = el.settings.initialLng;
      el.settings.configuredZoom = el.settings.initialZoom;
      // Disable cookies unless id specified.
      if (!el.id || !$.cookie) {
        el.settings.cookies = false;
      }
      // Apply settings stored in cookies.
      if (el.settings.cookies) {
        $.extend(el.settings, loadSettingsFromCookies(el, [
          'initialLat',
          'initialLng',
          'initialZoom',
          'baseLayer',
          'layerState'
        ]));
        if (Math.abs(el.settings.initialLat) > 90) {
          el.settings.initialLat = el.settings.configuredLat;
        }
        if (Math.abs(el.settings.initialLng) > 180) {
          el.settings.initialLng = el.settings.configuredLng;
        }
      }
      el.map = L.map(el.id).setView([el.settings.initialLat, el.settings.initialLng], el.settings.initialZoom)
        .on('click', function() {
          // Clear filters on any sources that resulted from the click on a
          // feature, unless it only just happened.
          if (!el.mapState.justClickedOnFeature) {
            $.each(el.callbacks.itemSelect, function eachCallback() {
              this(null);
            });
            el.mapState.sourcesToReloadOnMapClick.forEach(function eachSrc(src) {
              src.populate(false);
            });
            el.mapState.sourcesToReloadOnMapClick = [];
            deselectGridSquare(el);
          }
          el.mapState.justClickedOnFeature = false;
        });
      baseMaps = getBaseMaps(el);
      if (baseMaps.length === 0) {
        indiciaFns.controlFail(el, 'No base maps configured for map');
      }
      // Add the active base layer to the map.
      if (baseMaps[el.settings.baseLayer]) {
        baseMaps[el.settings.baseLayer].addTo(el.map);
      } else {
        // Fallback if layer missing, e.g. due to out of date cookie.
        baseMaps[Object.keys(baseMaps)[0]].addTo(el.map);
      }
      $.each(el.settings.layerConfig, function eachLayer(id, layer) {
        var group;
        var wmsOptions;
        if (layer.type === 'WMS') {
          wmsOptions = {
            layers: layer.layer,
            format: 'image/png',
            transparent: true
          };
          if (typeof layer.wmsOptions !== 'undefined') {
            $.extend(wmsOptions, layer.wmsOptions);
          }
          group = L.tileLayer.wms(layer.sourceUrl, wmsOptions);
        } else {
          if (layer.type && layer.type === 'heat') {
            group = L.heatLayer([], $.extend({ radius: 10 }, layer.style ? layer.style : {}));
          } else {
            group = L.featureGroup();
            // If linked to rows in a dataGrid or cardGallery, then clicking on
            // a feature can temporarily filter the grid.
            if (typeof el.settings.showSelectedRow !== 'undefined') {
              // Use preclick event as this must come before the map click for
              // the filter reset to work at correct time.
              group.on('preclick', function clickFeature(e) {
                $.each(el.callbacks.itemSelect, function eachCallback() {
                  this(e.layer);
                });
                if (e.layer.options.filterField && e.layer.options.filterValue) {
                  e.layer.setStyle(el.settings.selectedFeatureStyle);
                  deselectGridSquare(el);
                  el.mapState.selectedGridSquare = e.layer;
                  // Since we are applying a new set of filters, we can clear the
                  // list of sources that needed to be reloaded next time the map
                  // was clicked.
                  el.mapState.sourcesToReloadOnMapClick = [];
                  const selectedRowOutputSelector = typeof el.settings.showSelectedRow === 'string' ? '#' + el.settings.showSelectedRow : '#' + el.settings.showSelectedRow.join(',#');
                  $.each($(selectedRowOutputSelector), function() {
                    var source = this.settings.sourceObject;
                    var origFilter;
                    let filterValues;
                    // Reset filter if there is a pending population for
                    // another map click (grid is on a hidden tab).
                    if (typeof source.settings.filterToRestore !== 'undefined') {
                      source.settings.filterBoolClauses = source.settings.filterToRestore;
                      delete source.settings.filterToRestore;
                    } else {
                      if (!source.settings.filterBoolClauses) {
                        source.settings.filterBoolClauses = { };
                      }
                      if (!source.settings.filterBoolClauses.must) {
                        source.settings.filterBoolClauses.must = [];
                      }
                    }
                    // Keep the old filter.
                    origFilter = $.extend(true, {}, source.settings.filterBoolClauses);
                    if (e.layer.options.filterField === '_id') {
                      // Document feature, so data not aggregated. Need to find
                      // all features that intersect click.
                      filterValues = getFilterForClickedPoint(el.map, e.latlng, e.layer.options.filterField);
                    }
                    else {
                      // Aggregated data, so feature's filter will be
                      // configured to select all its records.
                      filterValues = [e.layer.options.filterValue];
                    }
                    source.settings.filterBoolClauses.must.push({
                      query_type: 'terms',
                      field: e.layer.options.filterField,
                      value: JSON.stringify(filterValues)
                    });
                    const excludeImpreciseRecords = indiciaFns.cookie('impreciseMapRefHandlingLimitTo1kmOrBetter') === 'true';
                    if (excludeImpreciseRecords) {
                      source.settings.filterBoolClauses.must.push({
                        query_type: 'range',
                        field: 'location.coordinate_uncertainty_in_meters',
                        value: [0, 1000]
                      });
                    }
                    // Temporarily populate just the linked grid with the
                    // filter to show the selected row.
                    source.settings.filterToRestore = origFilter;
                    source.populate(true, this);
                    // Map click will later clear this filter.
                    el.mapState.sourcesToReloadOnMapClick.push(source);
                    // Tell the map click not to clear this filter just yet.
                    el.mapState.justClickedOnFeature = true;
                  });
                }
              });
            }
          }
          group.on('add', function addEvent() {
            onAddLayer(el, this, id);
          });
          group.on('remove', function removeEvent() {
            onRemoveLayer(el, id);
          });
        }
        // Leaflet wants layers keyed by title.
        overlays[typeof layer.title === 'undefined' ? id : layer.title] = group;
        // Plugin wants them keyed by source ID.
        el.outputLayers[id] = group;
        // Add the group to the map
        if (layerEnabled(el, id, this)) {
          group.addTo(el.map);
        }
      });
      addTools(el, baseMaps, overlays);
      el.map.on('zoomend', function zoomEnd() {
        $.each(el.callbacks.zoomEnd, function eachCallback() {
          this(el);
        });
        if (el.mapState.selectedRowMarker !== null) {
          // Timeout needed as Leaflet objects not placed correctly until after
          // zoom complete.
          setTimeout(function() {
            ensureFeatureClear(el, el.mapState.selectedRowMarker);
          }, 100);
        }
      });
      el.map.on('move', function move() {
        $.each(el.callbacks.move, function eachCallback() {
          this(el);
        });
      });
      el.map.on('movestart', function moveStart() {
        $.each(el.callbacks.moveStart, function eachCallback() {
          this(el);
        });
      });
      el.map.on('moveend', function moveEnd() {
        $.each(el.callbacks.moveEnd, function eachCallback() {
          this(el);
        });
        if (el.settings.cookies) {
          indiciaFns.cookie('initialLat-' + el.id, el.map.getCenter().lat, { expires: 3650 });
          indiciaFns.cookie('initialLng-' + el.id, el.map.getCenter().lng, { expires: 3650 });
          indiciaFns.cookie('initialZoom-' + el.id, el.map.getZoom(), { expires: 3650 });
        }
      });
      if (el.settings.cookies) {
        el.map.on('baselayerchange', function baselayerchange(layer) {
          indiciaFns.cookie('baseLayer-' + el.id, layer.name, { expires: 3650 });
        });
      }
      // If map starts on a hidden tab, refresh it and add report boundaries
      // when it is first shown.
      if (!$(el).is(':visible')) {
        var tab = $(el).closest('.indicia-lazy-load');
        indiciaData.onTabShowFns['#' + tab[0].id].push(function() {
          window.setTimeout(function() {
            el.map.invalidateSize();
            indiciaFns.loadReportBoundaries(el);
          }, 200);
        });
      }
      // If settings specify a fixed location boundary to add to the map, fetch
      // the boundary and add it.
      if (el.settings.boundaryLocationId) {
        $.ajax({
          url: indiciaData.esProxyAjaxUrl + '/getLocationBoundaryGeom/' + (indiciaData.nid ? indiciaData.nid : 0),
          data: { location_id: el.settings.boundaryLocationId },
        })
        .done(function success(response) {
          if (response.boundary_geom) {
            showFeatureWkt(el, Proj4js.transform(new Proj4js.Proj('EPSG:900913'), new Proj4js.Proj('EPSG:4326'), response.boundary_geom), 0, 0, 0, {fillOpacity: 0});
          }
        });
      }
    },

    /*
     * Populate the map with Elasticsearch response data.
     *
     * @param obj sourceSettings
     *   Settings for the data source used to generate the response.
     * @param obj response
     *   Elasticsearch response data.
     * @param obj data
     *   Data sent in request.
     */
    populate: function populate(sourceSettings, response) {
      var el = this;
      var layers = getLayersForSource(el, sourceSettings.id);
      var bounds;
      let geomCounts = {};
      let maxCount = 0;
      $.each(layers, function eachLayer() {
        if (this.clearLayers) {
          this.clearLayers();
        } else {
          this.setLatLngs([]);
        }
      });

      // Are there document hits to map?
      if (response.hits.hits.length > 0) {
        const excludeImpreciseRecords = indiciaFns.cookie('impreciseMapRefHandlingLimitTo1kmOrBetter') === 'true';
        // First find the counts per polygon and the max count.
        $.each(response.hits.hits, function eachHit(i) {
          if (typeof geomCounts[this._source.location.point] === 'undefined') {
            geomCounts[this._source.location.point] = 0;
          }
          geomCounts[this._source.location.point]++;
          maxCount = Math.max(maxCount, geomCounts[this._source.location.point]);
        });
        $.each(response.hits.hits, function eachHit(i) {
          var fillOpacity;
          var latlon = this._source.location.point.split(',');
          var label = typeof this._source.taxon === 'undefined' || typeof this._source.event === 'undefined'
            ? null
            : indiciaFns.fieldConvertors.taxon_label(this._source) + '<br/>' +
            this._source.event.recorded_by + '<br/>' +
            indiciaFns.fieldConvertors.event_date(this._source);
          // Work out an opacity scale so that a zero count is 20%, max count is 70%.
          const targetOpacity = (0.2 + (0.5 * geomCounts[this._source.location.point] / maxCount));
          // Because we overlay multiple geometries, we reduce the opacity so
          // the end result is as expected.
          fillOpacity = 1 - Math.pow(1 - targetOpacity, 1 / geomCounts[this._source.location.point]);
          let hide = excludeImpreciseRecords && this._source.location.coordinate_uncertainty_in_meters > 1000;
          addFeature(el, sourceSettings.id, latlon, this._source.location.geom, this._source.location.coordinate_uncertainty_in_meters, fillOpacity, hide, '_id', this._id, label);
        });
        getLayerIdsForSource(el, sourceSettings.id).forEach(function(layer) {
          $.each(el.callbacks.populateDataLayerEnd, function eachCallback() {
            this(el, 'aggregation', response, maxCount, null, layer);
          });
        });
      }
      // Are there aggregations to map?
      if (typeof response.aggregations !== 'undefined') {
        if (sourceSettings.mode === 'mapGeoHash') {
          mapGeoHashAggregation(el, response, sourceSettings, layers);
        } else if (sourceSettings.mode === 'mapGridSquare') {
          mapGridSquareAggregation(el, response, sourceSettings, layers);
        }
      }
      if (sourceSettings.initialMapBounds && !el.settings.initialBoundsSet && layers.length > 0 && layers[0].getBounds) {
        bounds = layers[0].getBounds();
        if (bounds.isValid()) {
          el.map.fitBounds(layers[0].getBounds().pad(0.25));
          el.settings.initialBoundsSet = true;
        }
      }
    },

    /**
     * Binds to dataGrid and cardGallery callbacks.
     *
     * Binds to event handlers for row click (to select feature) and row double
     * click (to also zoom in).
     */
    bindControls: function bindControls() {
      var el = this;
      if (!indiciaFns.bindControl(el)) {
        return;
      }
      var settings = $(el)[0].settings;
      var controlClass;
      if (typeof settings.showSelectedRow !== 'undefined') {
        const selectedRowOutputSelector = typeof el.settings.showSelectedRow === 'string' ? '#' + el.settings.showSelectedRow : '#' + el.settings.showSelectedRow.join(',#');
        $.each($(selectedRowOutputSelector), function() {
          controlClass = $(this).data('idc-class');
          $(this)[controlClass]('on', 'itemSelect', function onItemSelect(tr) {
            rowSelected(el, tr, false);
          });
          $(this)[controlClass]('on', 'itemDblClick', function onItemDblClick(tr) {
            rowSelected(el, tr, true);
          });
        });
      }
    },

    /**
     * Adds a list of geoms to the map to display the boundary for report data.
     */
    addBoundaryGroup: function addBoundaryGroup(geoms, style) {
      var featureList = [];
      geoms.forEach(function(geom) {
        featureList.push(getFeatureFromGeom(geom, style).obj);
      });
      const group = L.featureGroup(featureList)
        .addTo(this.map);
      const bounds = group.getBounds();
      this.map.fitBounds(bounds, { maxZoom: 14 });
      addPrecisionFilterForReportBoundary(bounds);
    },

    /**
     * Clears the selected feature boundary (e.g. a selected location).
     */
    clearFeature: function clearFeature(featureName) {
      featureName = typeof featureName === 'undefined' ? 'selection' : featureName;
      if (this.mapState.managedFeatures[featureName]) {
        this.mapState.managedFeatures[featureName].removeFrom(this.map);
        delete this.mapState.managedFeatures[featureName];
      }
    },

    /**
     * Clears the selected feature boundary (e.g. a selected location).
     */
    clearSelectedGridSquare: function clearSelectedGridSquare() {
      deselectGridSquare(this);
    },

    /**
     * Shows a selected feature boundary (e.g. a selected location).
     */
    showFeature: function showFeature(geom, zoom, featureName, style) {
      // Set default style.
      if (typeof style === 'undefined') {
        style = {
          color: '#3333DD',
          fillColor: '#4444CC',
          fillOpacity: 0.05
        };
      }
      featureName = typeof featureName === 'undefined' ? 'selection' : featureName;
      if (this.mapState.managedFeatures[featureName]) {
        this.mapState.managedFeatures[featureName].removeFrom(this.map);
        delete this.mapState.managedFeatures[featureName];
      }
      this.mapState.managedFeatures[featureName] = showFeatureWkt(this, geom, 0, zoom, 14, style);
    },

    /**
     * Reset to the initial viewport (pan/zoom).
     */
    resetViewport: function resetViewport() {
      this.map.setView([this.settings.configuredLat, this.settings.configuredLng], this.settings.configuredZoom);
    },

    /**
     * Hook up event handlers.
     */
    on: function on(event, handler) {
      if (typeof this.callbacks[event] === 'undefined') {
        indiciaFns.controlFail(this, 'Invalid event handler requested for ' + event);
      }
      this.callbacks[event].push(handler);
    },

    /**
     * If using auto-sized grids, size of the grid recommended for current map zoom.
     *
     * Value in m.
     */
    getAutoSquareSize: function getAutoSquareSize() {
      var kms = autoGridSquareKms(this);
      return kms * 1000;
    },

    /**
     * If using auto-sized grids, name of the field holding the grid coordinates appropriate to current map zoom.
     *
     * Value in km.
     */
    getAutoSquareField: function getAutoSquareField() {
      var kms = autoGridSquareKms(this);
      return 'location.grid_square.' + kms + 'km.centre';
    },

    /**
     * Maps repopulate from a source only if layer enabled.
     */
    getNeedsPopulation: function getNeedsPopulation(source) {
      var needsPopulation = false;
      var el = this;
      $.each(getLayersForSource(el, source.settings.id), function eachLayer() {
        needsPopulation = el.map.hasLayer(this);
        // can abort loop once we have a hit.
        return !needsPopulation;
      });
      return needsPopulation;
      // @todo Disable layer if source linked to grid and no row selected.
    },

    /**
     * Exposes the leaflet invalidateSize method which can be used to force
     * a map repaint - especially valuable if the map is initialised when
     * not visible. In that case, call the method once the map is made visible.
     */
    invalidateSize: function invalidateSize() {
      this.map.invalidateSize();
    }
  };

  /**
   * Extend jQuery to declare leafletMap method.
   */
  $.fn.idcLeafletMap = function buildLeafletMap(methodOrOptions) {
    var passedArgs = arguments;
    var result;
    $.each(this, function callOnEachOutput() {
      if (methods[methodOrOptions]) {
        // Call a declared method.
        result = methods[methodOrOptions].apply(this, Array.prototype.slice.call(passedArgs, 1));
        return true;
      } else if (typeof methodOrOptions === 'object' || !methodOrOptions) {
        // Default to "init".
        if (!indiciaFns.initialiseControl(this)) {
          return true;
        }
        return methods.init.apply(this, passedArgs);
      }
      // If we get here, the wrong method was called.
      $.error('Method ' + methodOrOptions + ' does not exist on jQuery.idcLeafletMap');
      return true;
    });
    // If the method has no explicit response, return this to allow chaining.
    return typeof result === 'undefined' ? this : result;
  };

  /**
   * Loads the boundary defined by a report filter.
   *
   * Can be either from a location ID, or a search area polygon. Must be run
   * after the map has initialised.
   */
  indiciaFns.loadReportBoundaries = function(mapEl) {
    if (indiciaData.reportBoundaries) {
      $.each($('.idc-leafletMap:visible'), function eachMap() {
        var map = this;
        if (typeof mapEl === 'undefined' || mapEl === map) {
          if (!map.settings.initialBoundsSet) {
            $(map).idcLeafletMap('addBoundaryGroup', indiciaData.reportBoundaries, {
              color: '#3333DD',
              fillColor: '#4444CC',
              fillOpacity: 0.05
            });
            map.settings.initialBoundsSet = true;
          }
        }
      });
    }
  }
}());
