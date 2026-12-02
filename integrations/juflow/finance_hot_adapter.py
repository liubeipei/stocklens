"""Market-wide A-share hot-news feeds (not tied to a single stock).

Each class is a fixed RSSHub route behind a public home-page URL, so the user can
subscribe by pasting e.g. https://www.cls.cn/telegraph into JuFlow.
"""

from app.adapters.rsshub_base import RsshubBaseAdapter


class _FixedFeed(RsshubBaseAdapter):
    """RSSHub feed that has no per-user uid; the route is constant."""

    display_name_template = ""
    home_url_template = ""
    rsshub_route_template = ""

    def __init_subclass__(cls, **kwargs):
        super().__init_subclass__(**kwargs)
        cls.display_name_template = cls.name
        cls.home_url_template = cls.home_url

    async def resolve(self, url):
        info = await super().resolve(url)
        info.platform_uid = self.platform
        info.adapter_config = {"rsshub_route": self.rsshub_route_template}
        return info


class ClsTelegraphAdapter(_FixedFeed):
    platform = "cls_telegraph"
    name = "财联社电报"
    url_pattern = r"(https?://(?:www\.)?cls\.cn/telegraph)/?$"
    rsshub_route_template = "/cls/telegraph"
    home_url = "https://www.cls.cn/telegraph"


class ClsDepthAdapter(_FixedFeed):
    platform = "cls_depth"
    name = "财联社深度"
    url_pattern = r"(https?://(?:www\.)?cls\.cn/depth\?id=1000)$"
    rsshub_route_template = "/cls/depth/1000"
    home_url = "https://www.cls.cn/depth?id=1000"


class Ths724Adapter(_FixedFeed):
    platform = "ths_realtime"
    name = "同花顺快讯"
    url_pattern = r"(https?://news\.10jqka\.com\.cn/realtimenews\.html)$"
    rsshub_route_template = "/10jqka/realtimenews"
    home_url = "https://news.10jqka.com.cn/realtimenews.html"


class Jin10Adapter(_FixedFeed):
    platform = "jin10"
    name = "金十数据"
    url_pattern = r"(https?://(?:www\.)?jin10\.com/?)$"
    rsshub_route_template = "/jin10"
    home_url = "https://www.jin10.com/"


class YicaiBriefAdapter(_FixedFeed):
    platform = "yicai_brief"
    name = "第一财经快讯"
    url_pattern = r"(https?://(?:www\.)?yicai\.com/brief/?)$"
    rsshub_route_template = "/yicai/brief"
    home_url = "https://www.yicai.com/brief/"


ADAPTERS = (ClsTelegraphAdapter, ClsDepthAdapter, Ths724Adapter, Jin10Adapter, YicaiBriefAdapter)
